"""Kinova Gen3 adapters. Kortex credentials and the target stay on the server."""

import os
from ipaddress import IPv4Address
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .utils import config

KEYS = tuple(f"joint_id_{i}.pos" for i in range(7)) + ("gripper.pos",)


class Gen3Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    motion: bool = False
    speed: float = Field(default=5.0, gt=0, le=20.0)
    wrist: bool = False


def connection_info() -> dict[str, Any]:
    return {
        "ip": str(IPv4Address(os.environ.get("KINOVA_IP", "192.168.1.10"))),
        "port": int(os.environ.get("KINOVA_PORT", "10000")),
        "user": os.environ.get("KINOVA_USER", "admin"),
        "password_set": bool(os.environ.get("KINOVA_PASSWORD")),
        "sdk_configured": Path(os.environ.get("KORTEX_PYTHON", "")).is_file(),
    }


def robot_config(settings: Gen3Settings, cameras: dict | None = None):
    from lerobot.robots.kinova_gen3 import KinovaGen3Config

    target = connection_info()
    if not target["password_set"]:
        raise ValueError("Set KINOVA_PASSWORD in the terminal that starts LeLab.")
    if not target["sdk_configured"]:
        raise ValueError("Set KORTEX_PYTHON to the Python executable in the Kortex environment.")
    return KinovaGen3Config(
        ip=target["ip"],
        port=target["port"],
        kinova_user=target["user"],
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


def inference_options(settings: Gen3Settings, policy: dict, cameras: dict) -> list[str]:
    if not settings.motion:
        raise ValueError("Confirm Gen3 motion before inference")
    cfg = robot_config(settings)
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
        f"--robot.kinova_user={cfg.kinova_user}",
        f"--robot.max_speed_deg_s={cfg.max_speed_deg_s}",
        "--robot.home_on_connect=false",
        f"--robot.command_timeout_s={cfg.command_timeout_s}",
    ]
