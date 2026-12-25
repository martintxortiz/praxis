def main() -> None:
    import uvicorn

    uvicorn.run("praxis_api.main:app", host="0.0.0.0", port=8000)
