import json
from unittest.mock import MagicMock

import pytest
from pydantic import ValidationError

from lelab import record
from lelab.utils import config as device_config


def dual_request(**kwargs):
    return record.RecordingRequest(
        arm_mode="dual",
        leader_port="l1",
        follower_port="f1",
        leader_config="a.json",
        follower_config="b.json",
        right_arm={
            "leader_port": "l2",
            "follower_port": "f2",
            "leader_config": "c.json",
            "follower_config": "d.json",
        },
        dataset_repo_id="local/dual",
        single_task="handover",
        num_episodes=1,
        episode_time_s=1,
        reset_time_s=0,
        **kwargs,
    )


@pytest.mark.parametrize("field,value", [("leader_port", "f1"), ("follower_config", "b.json")])
def test_reject_reused_device(field, value):
    data = dual_request().model_dump()
    data["right_arm"][field] = value
    with pytest.raises(ValidationError):
        record.RecordingRequest(**data)


@pytest.mark.parametrize("fail", [True, False])
def test_record_dual(tmp_path, monkeypatch, fail):
    import pyarrow.parquet as pq

    from lerobot.robots.so_follower import so_follower
    from lerobot.scripts import lerobot_record
    from lerobot.teleoperators.so_leader import so_leader
    from lerobot.utils import constants

    monkeypatch.setattr(constants, "HF_LEROBOT_HOME", tmp_path)
    for key in ("LEADER_CONFIG_PATH", "FOLLOWER_CONFIG_PATH"):
        monkeypatch.setattr(device_config, key, str(tmp_path))
    motors = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper")
    for idx, name in enumerate("abcd", 1):
        calibration = {
            m: {"id": i, "drive_mode": 0, "homing_offset": idx, "range_min": 0, "range_max": 4095}
            for i, m in enumerate(motors, 1)
        }
        (tmp_path / f"{name}.json").write_text(json.dumps(calibration))
    buses = {}

    def make_bus(port, motors, calibration, **kwargs):
        bus = MagicMock(motors=motors, is_connected=False)
        buses[port] = bus

        def connect():
            if fail and port == "l2":
                raise ConnectionError("fourth device")
            bus.is_connected = True

        bus.connect.side_effect = connect
        bus.disconnect.side_effect = lambda *args: setattr(bus, "is_connected", False)
        value = calibration["gripper"].homing_offset
        bus.sync_read.return_value = dict.fromkeys(motors, float(value))
        return bus

    monkeypatch.setattr(so_follower, "SerialMotorsBus", make_bus)
    monkeypatch.setattr(so_leader, "SerialMotorsBus", make_bus)
    orig = lerobot_record.record_loop

    def take(**kw):
        kw["control_time_s"] = 0.25
        assert not kw["events"].get("simulated_save")
        kw["events"]["simulated_save"] = True
        orig(**kw)
        kw["events"]["_exit_early_triggered"] = True

    monkeypatch.setattr(lerobot_record, "record_loop", take)
    cfg = record.create_record_config(dual_request())
    events = dict.fromkeys(["stop_recording", "rerecord_episode", "exit_early"], False)
    if fail:
        with pytest.raises(RuntimeError, match="fourth device"):
            record.record_with_web_events(cfg, events)
    else:
        ds = record.record_with_web_events(cfg, events)
        assert ds.meta.robot_type == "bi_so_follower"
        rows = pq.read_table(next((cfg.dataset.root / "data").rglob("*.parquet"))).to_pylist()
        assert rows[0]["action"] == [1.0] * 6 + [3.0] * 6
        assert rows[0]["observation.state"] == [2.0] * 6 + [4.0] * 6
        assert ds.features["action"]["names"] == [
            f"{side}_{motor}.pos" for side in ("left", "right") for motor in motors
        ]
        events.clear()
        events.update(dict.fromkeys(["stop_recording", "rerecord_episode", "exit_early"], False))
        cfg = record.create_record_config(dual_request(resume=True))
        assert record.record_with_web_events(cfg, events).num_episodes == 2
    assert len(buses) == 4
    assert all(not bus.is_connected for bus in buses.values())


def test_dual_replay_and_teleoperation(tmp_path, monkeypatch):
    import math
    from threading import Event

    from lelab import replay, teleoperate
    from lelab.utils import config
    from lerobot.robots.so_follower import so_follower
    from lerobot.teleoperators.so_leader import so_leader

    for key in ("LEADER_CONFIG_PATH", "FOLLOWER_CONFIG_PATH"):
        monkeypatch.setattr(config, key, str(tmp_path))
    motors = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper")
    for idx, name in enumerate("abcd", 1):
        calibration = {
            m: {"id": i, "drive_mode": 0, "homing_offset": idx, "range_min": 0, "range_max": 4095}
            for i, m in enumerate(motors, 1)
        }
        (tmp_path / f"{name}.json").write_text(json.dumps(calibration))
    buses = {}

    def fake(port, motors, calibration, **kwargs):
        bus = MagicMock(motors=motors, is_connected=True)
        bus.sync_read.return_value = dict.fromkeys(motors, float(calibration["gripper"].homing_offset))
        buses[port] = bus
        return bus

    monkeypatch.setattr(so_follower, "SerialMotorsBus", fake)
    monkeypatch.setattr(so_leader, "SerialMotorsBus", fake)
    manager = MagicMock()
    frame = Event()
    manager.broadcast_joint_data_sync.side_effect = lambda msg: frame.set()
    request = dual_request().model_dump()
    result = teleoperate.handle_start_teleoperation(teleoperate.TeleoperateRequest(**request), manager)
    assert result["success"], result
    try:
        assert frame.wait(1)
    finally:
        teleoperate.handle_stop_teleoperation()
    joints = manager.broadcast_joint_data_sync.call_args.args[0]["joints"]
    assert joints["left_gripper"] == pytest.approx(math.radians(2))
    assert joints["right_gripper"] == pytest.approx(math.radians(4))
    assert all(bus.disconnect.called for bus in buses.values())
    actions = {f"{side}_{motor}.pos": v for side, v in (("left", 1.0), ("right", 3.0)) for motor in motors}
    monkeypatch.setattr(replay, "_episode_actions", lambda *args: ([actions], 30))
    reply = replay.handle_start_replay(replay.ReplayRequest(**request, episode_index=0))
    assert reply["success"], reply
    replay.replay_thread.join(2)
    assert not replay.replay_active and not replay.replay_error
    for port, value in [("f1", 1.0), ("f2", 3.0)]:
        assert buses[port].sync_write.call_args.args[1]["gripper"] == value
        assert buses[port].disconnect.called


def test_dual_inference_args(tmp_path, monkeypatch):
    from lelab import rollout

    monkeypatch.setattr(device_config, "FOLLOWER_CONFIG_PATH", str(tmp_path))
    req = rollout.InferenceRequest(**dual_request().model_dump(), policy_ref="unused")
    for name in ("b", "d"):
        (tmp_path / f"{name}.json").write_text(name)
    for dim in (6, 12):
        (tmp_path / "config.json").write_text(json.dumps({"output_features": {"action": {"shape": [dim]}}}))
        if dim == 6:
            with pytest.raises(ValueError):
                rollout._robot_args(req, str(tmp_path), "b", tmp_path)
    args = rollout._robot_args(req, str(tmp_path), "b", tmp_path)
    assert "--robot.type=bi_so_follower" in args
    assert "--robot.left_arm_config.port=f1" in args and "--robot.right_arm_config.port=f2" in args
    assert (tmp_path / "follower_left.json").read_text() == "b"
    assert (tmp_path / "follower_right.json").read_text() == "d"
