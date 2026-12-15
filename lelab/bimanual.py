"""SO-101 profile validation and private calibration aliases for bimanual sessions."""

import shutil
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Literal, Self

from pydantic import BaseModel, model_validator

from lerobot.robots import make_robot_from_config
from lerobot.robots.bi_so_follower import BiSOFollowerConfig
from lerobot.robots.so_follower import SOFollowerConfig
from lerobot.teleoperators import make_teleoperator_from_config
from lerobot.teleoperators.bi_so_leader import BiSOLeaderConfig
from lerobot.teleoperators.so_leader import SOLeaderConfig

from .gen3 import Gen3Settings
from .utils import config


class Follower(BaseModel):
    follower_port: str
    follower_config: str


class ArmPair(Follower):
    leader_port: str
    leader_config: str


def _validate_sides(left: Follower, right: Follower | None, dual: bool) -> None:
    if dual != (right is not None):
        raise ValueError("Select a right arm only in dual mode")
    if right is None:
        return
    ports = [left.follower_port, right.follower_port]
    roles = ["follower_config"]
    if isinstance(left, ArmPair) and isinstance(right, ArmPair):
        ports.extend([left.leader_port, right.leader_port])
        roles.append("leader_config")
    if any(not p.strip() for p in ports) or len({Path(p.strip()).resolve() for p in ports}) != len(ports):
        raise ValueError("Select distinct serial ports for all devices")
    for field in roles:
        names = [getattr(side, field) for side in (left, right)]
        if any(not name.strip() or Path(name).name != name or name in (".", "..") for name in names):
            raise ValueError("Select valid calibration files")
        if len({Path(name).stem for name in names}) != 2:
            raise ValueError("Use separate left and right calibration files")


class FollowerRequest(Follower):
    arm_mode: Literal["single", "dual", "kinova_gen3"] = "single"
    gen3: Gen3Settings | None = None
    right_arm: Follower | None = None

    @model_validator(mode="after")
    def validate_arms(self) -> Self:
        if (self.arm_mode == "kinova_gen3") != (self.gen3 is not None):
            raise ValueError("Gen3 requires matching device settings")
        _validate_sides(self, self.right_arm, self.arm_mode == "dual")
        return self


class PairRequest(ArmPair):
    arm_mode: Literal["single", "dual", "kinova_gen3"] = "single"
    gen3: Gen3Settings | None = None
    right_arm: ArmPair | None = None

    @model_validator(mode="after")
    def validate_arms(self) -> Self:
        if (self.arm_mode == "kinova_gen3") != (self.gen3 is not None):
            raise ValueError("Gen3 requires matching device settings")
        _validate_sides(self, self.right_arm, self.arm_mode == "dual")
        return self


def dual_configs(
    left: ArmPair, right: ArmPair, cameras: dict | None = None
) -> tuple[BiSOFollowerConfig, BiSOLeaderConfig]:
    return (
        BiSOFollowerConfig(
            id="follower",
            left_arm_config=SOFollowerConfig(port=left.follower_port),
            right_arm_config=SOFollowerConfig(port=right.follower_port),
            cameras=cameras or {},
        ),
        BiSOLeaderConfig(
            id="leader",
            left_arm_config=SOLeaderConfig(port=left.leader_port),
            right_arm_config=SOLeaderConfig(port=right.leader_port),
        ),
    )


def stage_calibrations(root: Path, role: str, left: str, right: str) -> None:
    # LeRobot appends the side to one common id. Never replace a user's calibration.
    folder = config.LEADER_CONFIG_PATH if role == "leader" else config.FOLLOWER_CONFIG_PATH
    for side, name in (("left", left), ("right", right)):
        shutil.copyfile(Path(folder) / f"{name}.json", root / f"{role}_{side}.json")


def _check_calibration(device: Any) -> None:
    for arm in (device.left_arm, device.right_arm):
        if set(arm.calibration) != set(arm.bus.motors):
            raise ValueError(f"Incomplete calibration for {arm.id}")


def make_dual_devices(
    robot_config: BiSOFollowerConfig,
    teleop_config: BiSOLeaderConfig,
    names: tuple[tuple[str, str], tuple[str, str]],
) -> tuple[Any, Any]:
    with TemporaryDirectory(prefix="lelab-so101-") as directory:
        root = Path(directory)
        (ll, lf), (rl, rf) = names
        stage_calibrations(root, "leader", ll, rl)
        stage_calibrations(root, "follower", lf, rf)
        robot = make_robot_from_config(replace(robot_config, calibration_dir=root))
        teleop = make_teleoperator_from_config(replace(teleop_config, calibration_dir=root))
        _check_calibration(robot)
        _check_calibration(teleop)
        return robot, teleop


def make_dual_followers(left: Follower, right: Follower, left_id: str, right_id: str) -> Any:
    with TemporaryDirectory(prefix="lelab-replay-") as directory:
        root = Path(directory)
        stage_calibrations(root, "follower", left_id, right_id)
        robot = make_robot_from_config(
            BiSOFollowerConfig(
                id="follower",
                calibration_dir=root,
                left_arm_config=SOFollowerConfig(port=left.follower_port),
                right_arm_config=SOFollowerConfig(port=right.follower_port),
            )
        )
        _check_calibration(robot)
        return robot


def connect_buses(devices: list[Any]) -> None:
    for device in devices:
        try:
            device.bus.connect()
        except Exception as exc:
            raise RuntimeError(f"Could not connect to {device.id} on {device.config.port}: {exc}") from exc
    for device in devices:
        device.bus.disable_torque()
        device.bus.write_calibration(device.calibration)
