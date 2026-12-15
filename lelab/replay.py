# Copyright 2026 The HuggingFace Inc. team. All rights reserved.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Replay a recorded episode on the follower arm: an in-process take on
lerobot-replay, so the dataset browser can stop it."""

import logging
import math
import threading
import time
from typing import Any

from lerobot.robots.so_follower import SO101Follower, SO101FollowerConfig
from lerobot.utils.robot_utils import precise_sleep

from . import episode_media, gen3
from .bimanual import FollowerRequest, connect_buses, make_dual_followers
from .utils.config import setup_follower_calibration_file
from .utils.devices import follower_lock, safe_disconnect_device

logger = logging.getLogger(__name__)

# Only the worker (or a failed start) clears this, so the follower stays
# claimed until it is actually released.
replay_active = False
replay_thread: threading.Thread | None = None
replay_error: str | None = None
_stop = threading.Event()


class ReplayRequest(FollowerRequest):
    dataset_repo_id: str
    episode_index: int


def _episode_actions(repo_id: str, episode_index: int) -> tuple[list[dict[str, float]], int]:
    """The episode's recorded actions as follower commands, and the dataset fps."""
    dataset_dir = episode_media.resolve_dataset_dir(repo_id)
    info = episode_media.read_info(dataset_dir)
    names = info["features"]["action"]["names"]
    if info.get("robot_type") == "kinova_gen3":
        if len(names) != 8 or set(names) != set(gen3.KEYS):
            raise ValueError("Invalid Gen3 joint names")
    elif info.get("robot_type") not in ("bi_so_follower", "so_follower", "so101_follower", "so100_follower"):
        raise ValueError("Replay requires an SO follower dataset")
    expected = {"bi_so_follower": 12, "kinova_gen3": 8}.get(info.get("robot_type"), 6)
    if len(set(names)) != expected or len(names) != expected:
        raise ValueError("Unexpected action layout")
    rows = episode_media.load_episode_actions(dataset_dir, episode_index)
    return [dict(zip(names, row, strict=True)) for row in rows], info["fps"]


def _release(robot: Any) -> None:
    if getattr(robot, "name", None) == "bi_so_follower":
        for arm in (robot.left_arm, robot.right_arm):
            safe_disconnect_device(arm, logger)
    else:
        safe_disconnect_device(robot, logger)


def handle_start_replay(request: ReplayRequest) -> dict[str, Any]:
    """Connect the follower synchronously, so a failure reaches the caller,
    then send the episode's actions at the recording's rate in the background."""
    global replay_active, replay_thread, replay_error

    from . import record as _record, rollout as _rollout, teleoperate as _teleoperate

    with follower_lock:
        if replay_active:
            return {"success": False, "message": "A replay is already running"}
        if _record.recording_active:
            return {"success": False, "message": "Recording is currently active. Stop it first."}
        if _teleoperate.teleoperation_active:
            return {"success": False, "message": "Teleoperation is currently active. Stop it first."}
        if _rollout.inference_active:
            return {"success": False, "message": "Inference is currently active. Stop it first."}
        replay_active = True
        replay_error = None
        _stop.clear()

    robot = None
    try:
        actions, fps = _episode_actions(request.dataset_repo_id, request.episode_index)

        if not request.gen3:
            follower_id = setup_follower_calibration_file(request.follower_config)
        right = request.right_arm
        if not actions or fps <= 0:
            raise ValueError("No playable frames in this episode")
        if request.gen3:
            from lerobot.robots import make_robot_from_config

            if not request.gen3.motion or set(actions[0]) != set(gen3.KEYS):
                raise ValueError("Confirm motion and select a Gen3 episode")
            if any(
                not all(math.isfinite(v) for v in row.values()) or not 0 <= row["gripper.pos"] <= 1
                for row in actions
            ):
                raise ValueError("Invalid Gen3 replay values")
            robot = make_robot_from_config(gen3.robot_config(request.gen3))
            robot.connect(calibrate=False)
        elif len(actions[0]) == 8:
            raise ValueError("Select Kinova Gen3 to replay this dataset")
        elif right is not None:
            right_id = setup_follower_calibration_file(right.follower_config)
            robot = make_dual_followers(request, right, follower_id, right_id)
            if set(actions[0]) != set(robot.action_features):
                raise ValueError("Replay requires all twelve SO-101 joint names")
            connect_buses([robot.left_arm, robot.right_arm])
        else:
            if any(key.startswith(("left_", "right_")) for key in actions[0]):
                raise ValueError("Select both arms to replay this dataset")
            robot = SO101Follower(SO101FollowerConfig(port=request.follower_port, id=follower_id))
            try:
                robot.bus.connect()
            except Exception as e:
                raise RuntimeError(
                    f"Could not connect to the follower arm on {request.follower_port}. "
                    "Make sure it's plugged in and powered on, then try again."
                ) from e
            # Feetech motors only store calibration registers with the torque off.
            robot.bus.disable_torque()
            robot.bus.write_calibration(robot.calibration)
        if not request.gen3:
            robot.configure()
    except Exception as e:
        _release(robot)
        replay_active = False
        logger.error(f"Failed to start replay: {e}")
        return {"success": False, "message": str(e)}

    def replay_worker():
        global replay_active, replay_error

        try:
            for action in actions:
                if _stop.is_set():
                    break
                start = time.perf_counter()
                robot.send_action(action)
                precise_sleep(1 / fps - (time.perf_counter() - start))
        except Exception as e:
            logger.error(f"Replay failed: {e}")
            replay_error = str(e)
        finally:
            _release(robot)
            replay_active = False
            logger.info("Replay ended")

    replay_thread = threading.Thread(target=replay_worker, name="replay-worker", daemon=True)
    replay_thread.start()

    return {"success": True, "message": "Replay started"}


def handle_stop_replay() -> dict[str, Any]:
    """Signal the worker and wait for it to release the arm."""
    if not replay_active:
        return {"success": False, "message": "No replay is running"}

    _stop.set()
    worker = replay_thread
    if worker is not None:
        worker.join(timeout=5.0)
        if worker.is_alive():
            logger.warning("Replay worker did not exit within 5s")
            return {"success": False, "message": "The replay has not released the arm yet"}

    return {"success": True, "message": "Replay stopped"}


def handle_replay_status() -> dict[str, Any]:
    return {"replay_active": replay_active, "error": replay_error}
