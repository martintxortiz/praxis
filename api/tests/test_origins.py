import unittest

from praxis_api.telemetry.router import _allowed_origins


class AllowedOriginsTests(unittest.TestCase):
    def test_normalizes_whitespace_trailing_slashes_and_bare_domains(self) -> None:
        origins = _allowed_origins(
            {
                "ALLOWED_ORIGINS": " https://atalase.tech/ , http://localhost:3000/ , praxis.atalase.tech ",
            }
        )
        self.assertEqual(
            origins,
            {"https://atalase.tech", "http://localhost:3000", "https://praxis.atalase.tech"},
        )

    def test_includes_coolify_web_service_urls_and_strips_internal_port(self) -> None:
        origins = _allowed_origins(
            {
                "ALLOWED_ORIGINS": "http://localhost:3000",
                "SERVICE_URL_WEB_3000": "https://praxis.atalase.tech:3000/",
                "SERVICE_FQDN_WEB": "atalase.tech",
            }
        )
        self.assertEqual(
            origins,
            {"http://localhost:3000", "https://praxis.atalase.tech", "https://atalase.tech"},
        )


if __name__ == "__main__":
    unittest.main()
