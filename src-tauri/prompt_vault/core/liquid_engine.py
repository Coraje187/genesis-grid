import ipaddress
import socket
from pathlib import Path
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup
from jinja2.sandbox import SandboxedEnvironment

SENSITIVE_PATH_PARTS = {
    ".ssh",
    ".gnupg",
    ".aws",
    ".kube",
    ".docker",
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".git-credentials",
}


def _is_blocked_ip(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _validate_outbound_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Blocked unsupported URL scheme: {parsed.scheme}")
    host = parsed.hostname
    if not host:
        raise ValueError("URL must include a valid host")
    host_lower = host.lower()
    if (
        host_lower == "localhost"
        or host_lower.endswith(".localhost")
        or host_lower.endswith(".local")
        or host_lower.endswith(".internal")
        or host_lower == "metadata.google.internal"
    ):
        raise ValueError(f"Blocked local/internal host: {host}")

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError(f"Host did not resolve: {host}")
    for info in infos:
        ip_str = info[4][0]
        if _is_blocked_ip(ip_str):
            raise ValueError(f"Blocked private/loopback/metadata IP: {ip_str}")
    return url.strip()


class LiquidEngine:
    def __init__(self, base_dir: str = "."):
        self.base_dir = Path(base_dir).resolve()
        self.env = SandboxedEnvironment(autoescape=False)

    def _read_file(self, filepath: str) -> str:
        """Helper to read local files safely confined within base_dir."""
        if not filepath or "\x00" in filepath:
            return "[Error: Invalid file path]"
        candidate = (self.base_dir / filepath).resolve()
        try:
            rel = candidate.relative_to(self.base_dir)
        except ValueError:
            return "[Error: Access denied — path escapes base directory]"

        for part in rel.parts:
            if part.lower() in SENSITIVE_PATH_PARTS:
                return "[Error: Access denied — sensitive path blocked]"

        if not candidate.is_file():
            return f"[Error: File {filepath} not found]"
        with open(candidate, "r", encoding="utf-8") as f:
            return f.read()

    def _fetch_url(self, url: str) -> str:
        """Helper to fetch and scrape a webpage with SSRF validation."""
        try:
            safe_url = _validate_outbound_url(url)
            response = requests.get(safe_url, timeout=10, allow_redirects=False)
            if response.is_redirect:
                return "[Error: Redirects are disabled for safety]"
            response.raise_for_status()
            soup = BeautifulSoup(response.text, "html.parser")
            return " ".join(soup.get_text(separator=" ").split())
        except Exception as e:
            return f"[Error fetching URL: {str(e)}]"

    def render(self, template_str: str, **kwargs) -> str:
        """Renders the prompt template inside a Jinja2 SandboxedEnvironment."""
        template = self.env.from_string(template_str)

        context = {
            "read_file": self._read_file,
            "fetch_url": self._fetch_url,
        }
        context.update(kwargs)

        return template.render(**context)
