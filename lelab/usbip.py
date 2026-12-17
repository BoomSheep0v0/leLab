"""Linux USB/IP client for devices already exported by a trusted LAN host."""

import os
import re
import subprocess
import threading
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field, field_validator

_NETWORKS = tuple(
    IPv4Network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10")
)
_BUS = r"[0-9]+-[0-9]+(?:\.[0-9]+)*"
_DEVICE = re.compile(rf"^\s*({_BUS}):[ \t]+(.+)$")
_attach_lock = threading.Lock()


def check_origin(request: Request) -> None:
    # The rest of LeLab allows wildcard CORS. Do not expose USB imports to arbitrary websites.
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).hostname != request.url.hostname:
        raise HTTPException(403, "Open LeLab on the same host as the USB/IP client.")


class Host(BaseModel):
    host: IPv4Address

    @field_validator("host")
    @classmethod
    def lan_only(cls, host: IPv4Address) -> IPv4Address:
        if not any(host in net for net in _NETWORKS):
            raise ValueError("Expected a private LAN IPv4 address")
        return host


class Attachment(Host):
    busid: str = Field(pattern=rf"^{_BUS}$", max_length=31)


def _foreground_terminal() -> bool:
    try:
        return os.isatty(0) and os.tcgetpgrp(0) == os.getpgrp()
    except (AttributeError, OSError):
        return False


def _run(*args: str, privileged: bool = False, prompt: bool = False) -> str:
    binary = next((p for p in ("/usr/bin/usbip", "/usr/sbin/usbip") if Path(p).is_file()), None)
    if not binary:
        raise HTTPException(503, "Install the Linux usbip client on the LeLab server.")
    command = [binary, *args]
    interactive = privileged and prompt and _foreground_terminal()
    if privileged and os.geteuid() != 0:
        # sudo reads from the controlling terminal. LeLab never handles credentials.
        options = (
            ["-p", f"[LeLab] usbip {' '.join(args)} — sudo password for %u: "] if interactive else ["-n"]
        )
        command = ["/usr/bin/sudo", *options, "--", *command]
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=120 if interactive else 8,
            stdin=subprocess.DEVNULL,
            env={**os.environ, "LC_ALL": "C"},
        )
    except subprocess.TimeoutExpired as exc:
        if interactive:
            raise HTTPException(504, "终端授权或挂载超时，请刷新设备列表后重试。") from exc
        raise HTTPException(
            504, "USB/IP timed out. Check TCP port 3240 and refresh the device list."
        ) from exc
    except OSError as exc:
        raise HTTPException(503, f"Cannot start {command[0]} on the LeLab server.") from exc
    error = result.stderr.strip()
    if result.returncode and "sudo:" in error:
        if interactive:
            raise HTTPException(403, "终端 sudo 授权失败，请检查密码和账号权限。")
        raise HTTPException(403, "需要 sudo 权限。请在服务器的交互式终端中启动 lelab，再点击挂载。")
    if args == ("port",):
        # Some usbip versions exit successfully even when /run/vhci_hcd/port*
        # is private. An incomplete port listing cannot rule out duplicate imports.
        ports = len(re.findall(r"^Port \d+:", result.stdout, re.MULTILINE))
        if (
            "read_record" in error
            or "Permission denied" in error
            or ports > result.stdout.count("-> usbip://")
        ):
            raise HTTPException(502 if privileged else 403, "无法读取已挂载设备的来源。")
    if result.returncode:
        if "vhci" in error:
            raise HTTPException(503, "Check the vhci_hcd module and USB/IP permissions on the LeLab server.")
        raise HTTPException(
            502, error[:300] or f"usbip {args[0]} failed. Check the host and device availability."
        )
    return result.stdout


def _exports(host: str) -> dict[str, str]:
    output = _run("list", "-r", host)
    return {m[1]: m[2].strip() for line in output.splitlines() if (m := _DEVICE.match(line))}


def _imports(host: str, *, prompt: bool = False) -> set[str]:
    try:
        output = _run("port")
    except HTTPException as exc:
        if exc.status_code != 403:
            raise
        output = _run("port", privileged=True, prompt=prompt)
    return set(re.findall(rf"-> usbip://{re.escape(host)}:3240/({_BUS})\s*$", output, re.MULTILINE))


def list_devices(request: Host) -> dict:
    host = str(request.host)
    exports = _exports(host)
    warning = None
    try:
        imported = _imports(host)
    except HTTPException as exc:
        imported = set()
        warning = exc.detail
        if exc.status_code == 403 and _foreground_terminal():
            warning = "部分设备状态需要授权。点击挂载后，请在启动 LeLab 的终端确认。"
    devices = [
        {
            "busid": busid,
            "description": exports.get(busid, "Imported device"),
            "attached": None if warning else busid in imported,
        }
        for busid in sorted(exports.keys() | imported)
    ]
    return {"devices": devices, "warning": warning}


def attach_device(request: Attachment) -> dict[str, str]:
    host = str(request.host)
    with _attach_lock:
        if request.busid not in _exports(host):
            raise HTTPException(409, "Device no longer exported. Refresh the list.")
        if request.busid in _imports(host, prompt=True):
            return {"status": "already attached"}
        _run("attach", "-r", host, "-b", request.busid, privileged=True, prompt=True)
    return {"status": "attached"}
