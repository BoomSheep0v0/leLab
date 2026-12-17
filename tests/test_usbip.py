import subprocess
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from lelab import usbip

HOST = "192.168.1.42"
EXPORTS = """Exportable USB devices
======================
 - 192.168.1.42
      1-1.3: QinHeng : USB Serial (1a86:7523)
           : /sys/devices/platform/example
           :  0 - Vendor Specific Class (ff/00/00)
        2-2: USB Camera (abcd:1234)
"""
PORTS = """Port 00: <Port in Use> at Full Speed
       3-1 -> usbip://192.168.1.42:3240/1-1.3
       3-2 -> usbip://192.168.1.43:3240/2-2
"""


def test_usbip_listing(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    run = Mock(side_effect=[EXPORTS, PORTS])
    monkeypatch.setattr(usbip, "_run", run)
    response = client.post("/usbip/list", json={"host": HOST})
    assert response.json() == {
        "warning": None,
        "devices": [
            {"busid": "1-1.3", "description": "QinHeng : USB Serial (1a86:7523)", "attached": True},
            {"busid": "2-2", "description": "USB Camera (abcd:1234)", "attached": False},
        ],
    }


@pytest.mark.parametrize(("busid", "status"), [("1-1.3", 200), ("2-2", 200), ("2-9", 409), ("1-2;id", 422)])
def test_usbip_attach(client: TestClient, monkeypatch: pytest.MonkeyPatch, busid: str, status: int) -> None:
    run = Mock(side_effect=[EXPORTS, PORTS, ""])
    monkeypatch.setattr(usbip, "_run", run)
    response = client.post("/usbip/attach", json={"host": HOST, "busid": busid})
    assert response.status_code == status
    if busid == "2-2":
        run.assert_called_with("attach", "-r", HOST, "-b", busid, privileged=True, prompt=True)
    else:
        assert not any(c.args[0] == "attach" for c in run.call_args_list)


def test_usbip_invalid_hosts(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    run = Mock()
    monkeypatch.setattr(usbip, "_run", run)
    for host in ("127.0.0.1", "example.org", "8.8.8.8", "10.0.0.1;id"):
        assert client.post("/usbip/list", json={"host": host}).status_code == 422
    response = client.post("/usbip/list", json={"host": HOST}, headers={"Origin": "https://other.example"})
    assert response.status_code == 403
    run.assert_not_called()


def test_usbip_permissions_and_timeout(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    run = Mock(
        side_effect=[
            subprocess.CompletedProcess([], 0, EXPORTS, ""),
            subprocess.CompletedProcess([], 0, "Port 00: <Port in Use>", "usbip: error: read_record"),
            subprocess.CompletedProcess([], 1, "", "sudo: a password is required"),
            subprocess.TimeoutExpired("usbip", 8),
        ]
    )
    monkeypatch.setattr(usbip.Path, "is_file", lambda self: True)
    monkeypatch.setattr(usbip.os, "geteuid", lambda: 1000, raising=False)
    monkeypatch.setattr(usbip, "_foreground_terminal", lambda: False)
    monkeypatch.setattr(usbip.subprocess, "run", run)
    result = client.post("/usbip/list", json={"host": HOST}).json()
    assert result["devices"][0]["attached"] is None
    assert "sudo" in result["warning"]
    assert run.call_args_list[1].args[0] == ["/usr/bin/usbip", "port"]
    assert run.call_args.args[0] == ["/usr/bin/sudo", "-n", "--", "/usr/bin/usbip", "port"]
    assert client.post("/usbip/list", json={"host": HOST}).status_code == 504
