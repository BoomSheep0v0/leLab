"""Kinova Gen3 adapters. Keep Kortex credentials on the server and bind address overrides to the selected robot."""

import json
import os
import secrets
from ipaddress import IPv4Address
from pathlib import Path
from threading import Lock
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .utils import config

KEYS = tuple(f"joint_id_{i}.pos" for i in range(7)) + ("gripper.pos",)


class Gen3Address(BaseModel):
    ip: IPv4Address
    port: int = Field(ge=1, le=65535, strict=True)
    username: str | None = Field(default=None, min_length=1)
    password: SecretStr = Field(default=SecretStr(""), repr=False)
    address_token: str = Field(default="", repr=False)


# A browser tab holds only a random handle. Keep the actual credentials local to
# this server process and retire the old handle when the form is resubmitted.
_logins: dict[str, Gen3Address] = {}
_login_lock = Lock()


def _login(token: str) -> Gen3Address | None:
    with _login_lock:
        return _logins.get(token)


def authorize_address(address: Gen3Address) -> dict[str, str | int]:
    target = connection_info()
    ip = str(address.ip)
    user = address.username.strip() if address.username is not None else target["user"]
    if not user or any(ord(char) < 32 for char in user):
        raise ValueError("Enter a Kortex username.")
    password = address.password
    if not password.get_secret_value():
        previous = _login(address.address_token)
        if previous and (previous.ip, previous.port, previous.username) == (address.ip, address.port, user):
            password = previous.password
        elif (ip, address.port, user) == (target["ip"], target["port"], target["user"]):
            password = SecretStr(os.environ.get("KINOVA_PASSWORD", ""))
        if not password.get_secret_value():
            raise PermissionError("Enter the Kortex password for this robot and username.")
    token = secrets.token_urlsafe(32)
    login = Gen3Address(ip=address.ip, port=address.port, username=user, password=password)
    with _login_lock:
        _logins.pop(address.address_token, None)
        if len(_logins) >= 64:
            _logins.pop(next(iter(_logins)))
        _logins[token] = login
    return {"ip": ip, "port": address.port, "username": user, "address_token": token}


class Gen3Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ip: IPv4Address | None = None
    port: int | None = Field(default=None, ge=1, le=65535, strict=True)
    address_token: str = Field(default="", repr=False)
    username: str | None = None
    motion: bool = False
    speed: float = Field(default=5.0, gt=0, le=20.0)
    wrist: bool = False


def connection_info(token: str = "") -> dict[str, Any]:
    return _connection_info(_login(token), bool(token))


def _connection_info(login: Gen3Address | None, has_token: bool) -> dict[str, Any]:
    if login:
        return {
            "ip": str(login.ip),
            "port": login.port,
            "user": login.username,
            "password_set": True,
            "sdk_configured": Path(os.environ.get("KORTEX_PYTHON", "")).is_file(),
        }
    return {
        "ip": str(IPv4Address(os.environ.get("KINOVA_IP", "192.168.1.10"))),
        "port": int(os.environ.get("KINOVA_PORT", "10000")),
        "user": os.environ.get("KINOVA_USER", "admin"),
        "password_set": not has_token and bool(os.environ.get("KINOVA_PASSWORD")),
        "sdk_configured": Path(os.environ.get("KORTEX_PYTHON", "")).is_file(),
    }


def robot_config(settings: Gen3Settings, cameras: dict | None = None):
    from lerobot.robots.kinova_gen3 import KinovaGen3Config

    login = _login(settings.address_token)
    target = _connection_info(login, bool(settings.address_token))
    ip = str(settings.ip) if settings.ip is not None else target["ip"]
    port = settings.port or target["port"]
    user = settings.username if settings.username is not None else target["user"]
    if (ip, port, user) != (target["ip"], target["port"], target["user"]):
        raise ValueError("Apply the Gen3 connection details on Home before connecting.")
    password = login.password.get_secret_value() if login else os.environ.get("KINOVA_PASSWORD", "")
    if not target["password_set"] or not password:
        raise ValueError("Enter your Kortex username and password on the Gen3 panel.")
    if not target["sdk_configured"]:
        raise ValueError("Set KORTEX_PYTHON to the Python executable in the Kortex environment.")
    return KinovaGen3Config(
        ip=ip,
        port=port,
        kinova_user=user,
        kinova_pwd=password,
        home_on_connect=False,
        no_op=not settings.motion,
        max_speed_deg_s=settings.speed,
        command_timeout_s=0.5,
        cameras=cameras or {},
    )


def leader_config(port: str, filename: str):
    from lerobot.teleoperators.kinova_gen3_so101_leader import KinovaGen3So101LeaderConfig

    folder = Path(config.LEADER_CONFIG_PATH)
    if (
        not port.strip()
        or not filename
        or Path(filename).name != filename
        or not (folder / filename).is_file()
    ):
        raise ValueError("Select a calibrated SO-101 leader in the Gen3 profile.")
    return KinovaGen3So101LeaderConfig(port=port, id=Path(filename).stem, calibration_dir=folder)


def connect(robot: Any, leader: Any | None) -> None:
    if leader is not None:
        if set(leader.calibration) != set(leader.bus.motors):
            raise ValueError("Incomplete SO-101 leader calibration")
        leader.bus.connect()
        leader.bus.disable_torque()
        leader.bus.write_calibration(leader.calibration)
        leader.configure()
    robot.connect(calibrate=False)


def vision_config(camera: dict):
    from lerobot.cameras.kinova_gen3_vision import KinovaGen3VisionCameraConfig

    return KinovaGen3VisionCameraConfig(
        width=camera["width"], height=camera["height"], fps=camera.get("fps", 30)
    )


def inference_options(
    settings: Gen3Settings, policy: dict, cameras: dict, *, env: dict[str, str] | None = None
) -> list[str]:
    if not settings.motion:
        raise ValueError("Confirm Gen3 motion before inference")
    cfg = robot_config(settings)
    if env is not None:
        # Only the rollout child needs this value. Keep it out of argv and process-wide settings.
        env["KINOVA_PASSWORD"] = cfg.kinova_pwd
    for group, key in (("output_features", "action"), ("input_features", "observation.state")):
        shape = ((policy.get(group) or {}).get(key) or {}).get("shape")
        if shape != [8] and (key == "action" or shape):
            raise ValueError(f"Gen3 requires eight values for {key}")
    names = policy.get("action_feature_names")
    if names and (len(names) != 8 or set(names) != set(KEYS)):
        raise ValueError("Checkpoint joint names do not match Kinova Gen3")
    expected = {
        key.removeprefix("observation.images.")
        for key, feature in (policy.get("input_features") or {}).items()
        if feature.get("type") == "VISUAL"
    }
    if set(cameras) != expected:
        raise ValueError("Bind exactly the cameras required by this checkpoint")
    for name, camera in cameras.items():
        if camera.get("type") == "kinova_gen3_vision":
            if name != "wrist" or not settings.wrist:
                raise ValueError("Select the integrated Gen3 wrist camera")
            vision_config(camera)
    return [
        "--robot.type=kinova_gen3",
        f"--robot.ip={cfg.ip}",
        f"--robot.port={cfg.port}",
        f"--robot.kinova_user={json.dumps(cfg.kinova_user)}",
        f"--robot.max_speed_deg_s={cfg.max_speed_deg_s}",
        "--robot.home_on_connect=false",
        f"--robot.command_timeout_s={cfg.command_timeout_s}",
    ]
