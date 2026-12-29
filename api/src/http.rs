use std::time::Duration;

use axum::{
    extract::{FromRequest, FromRequestParts, Request, rejection},
    http::{HeaderMap, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use tokio::time;

use crate::db;

const GIVE_UP: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    detail: String,
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn new(status: StatusCode, detail: impl Into<String>) -> Self {
        Self { status, detail: detail.into() }
    }

    pub fn invalid(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, detail)
    }

    pub fn not_found(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, detail)
    }

    pub fn conflict(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, detail)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        #[derive(Serialize)]
        struct Body {
            detail: String,
        }
        (self.status, Json(Body { detail: self.detail })).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        if db::is_bad_data(&error) {
            return Self::invalid("The database cannot store this value");
        }
        tracing::error!("A request failed: {error}");
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "The database did not answer")
    }
}

#[derive(FromRequest)]
#[from_request(via(axum::Json), rejection(ApiError))]
pub struct Json<T>(pub T);

impl<T: Serialize> IntoResponse for Json<T> {
    fn into_response(self) -> Response {
        axum::Json(self.0).into_response()
    }
}

#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Path), rejection(ApiError))]
pub struct Path<T>(pub T);

#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Query), rejection(ApiError))]
pub struct Query<T>(pub T);

impl From<rejection::JsonRejection> for ApiError {
    fn from(rejection: rejection::JsonRejection) -> Self {
        let status = rejection.status();
        Self::new(if status == StatusCode::PAYLOAD_TOO_LARGE { status } else { StatusCode::UNPROCESSABLE_ENTITY }, rejection.body_text())
    }
}

impl From<rejection::PathRejection> for ApiError {
    fn from(rejection: rejection::PathRejection) -> Self {
        Self::invalid(rejection.body_text())
    }
}

impl From<rejection::QueryRejection> for ApiError {
    fn from(rejection: rejection::QueryRejection) -> Self {
        Self::invalid(rejection.body_text())
    }
}

pub fn is_own_page(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()) else { return false };
    let Some((scheme @ ("http" | "https"), address)) = origin.split_once("://") else { return false };
    if scheme == "http" && headers.get("x-forwarded-proto").is_some_and(|proto| proto == "https") {
        return false;
    }
    let host = headers.get("x-forwarded-host").or_else(|| headers.get(header::HOST));
    !address.is_empty() && host.is_some_and(|host| host.as_bytes().eq_ignore_ascii_case(address.as_bytes()))
}

pub async fn finish(request: Request, next: Next) -> Response {
    let headers = request.headers();
    if !request.method().is_safe()
        && (headers.get("sec-fetch-site").is_some_and(|site| site != "same-origin")
            || (headers.contains_key(header::ORIGIN) && !is_own_page(headers)))
    {
        return ApiError::new(StatusCode::FORBIDDEN, "Only pages of Praxis can make changes").into_response();
    }
    let is_change = request.method() != Method::GET;
    let answer = async {
        time::timeout(GIVE_UP, next.run(request)).await.unwrap_or_else(|_| {
            tracing::error!("A request took too long");
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "The request took too long").into_response()
        })
    };
    if !is_change {
        return answer.await;
    }
    tokio::spawn(answer).await.unwrap_or_else(|error| {
        tracing::error!("A request stopped: {error}");
        ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong in the API").into_response()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pages_of_praxis_are_accepted() {
        let check = |origin: Option<&'static str>, forwarded: Option<&'static str>| {
            let mut headers = HeaderMap::new();
            headers.insert(header::HOST, "api:8000".parse().unwrap());
            for (name, value) in [("origin", origin), ("x-forwarded-host", forwarded)] {
                if let Some(value) = value {
                    headers.insert(name, value.parse().unwrap());
                }
            }
            is_own_page(&headers)
        };
        assert!(check(Some("http://API:8000"), None));
        assert!(check(Some("https://praxis.example.com"), Some("praxis.example.com")));
        for origin in [None, Some("null"), Some("https://evil.example"), Some("https://"), Some("")] {
            assert!(!check(origin, Some("praxis.example.com")), "{origin:?}");
        }
        assert!(!check(Some("https://"), Some("")));
    }
}
