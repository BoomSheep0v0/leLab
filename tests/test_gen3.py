"""Exercise the real LeRobot Gen3 stack without opening sockets, USB or cameras."""

import json
import sys
import threading
from unittest.mock import MagicMock

import pytest

from lelab import gen3, record, replay, rollout, teleoperate
from lerobot.robots.kinova_gen3 import kinova_gen3
from lerobot.teleoperators.so_leader import so_leader
from lerobot.utils import constants


@pytest.fixture()
def rig(tmp_path, monkeypatch):
    monkeypatch.setenv("KORTEX_PYTHON", sys.executable)
    monkeypatch.setenv("KINOVA_PASSWORD", "fake-test-password")
    monkeypatch.setenv("KINOVA_IP", "192.0.2.10")
    monkeypatch.setattr(constants, "HF_LEROBOT_HOME", tmp_path)
    monkeypatch.setattr(gen3.config, "LEADER_CONFIG_PATH", str(tmp_path))
    motors = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
    calibration = {
        m: {"id": i, "drive_mode": 0, "homing_offset": 0, "range_min": 0, "range_max": 4095}
        for i, m in enumerate(motors, 1)
    }
    (tmp_path / "leader.json").write_text(json.dumps(calibration))
    bus = MagicMock(is_connected=True, motors=calibration)
    bus.sync_read.return_value = dict(zip(motors, [1, 2, 3, 4, 5, 25], strict=True))
    monkeypatch.setattr(so_leader, "SerialMotorsBus", lambda **kwargs: bus)
    client = MagicMock()
    client.request.side_effect = lambda msg: (
        [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 0.5] if msg[0] == "read" else None
    )
    monkeypatch.setattr(kinova_gen3, "KortexClient", lambda _: client)
    return client, bus


def args(motion=True):
    return {
        "arm_mode": "kinova_gen3",
        "gen3": {"motion": motion},
        "leader_port": "mock",
        "leader_config": "leader.json",
        "follower_port": "",
        "follower_config": "",
    }


@pytest.mark.parametrize("motion", [True, False])
def test_monitor_and_teleoperation(rig, motion):
    client, bus = rig
    manager = MagicMock()
    got = threading.Event()
    manager.broadcast_joint_data_sync.side_effect = lambda data: got.set()
    request = teleoperate.TeleoperateRequest(**args(motion))
    if not motion:
        request.leader_config = ""
    result = teleoperate.handle_start_teleoperation(request, manager)
    assert result["success"], result
    try:
        assert got.wait(2)
        assert manager.broadcast_joint_data_sync.call_args.args[0]["joints"]["joint_id_6.pos"] == 7
        assert bus.connect.called == motion
    finally:
        teleoperate.handle_stop_teleoperation()
    if not motion:
        assert all(call.args[0][0] == "read" for call in client.request.call_args_list)
    assert client.close.called


def test_gen3_record_resume_replay(rig, monkeypatch):
    import pyarrow.parquet as pq

    from lerobot.scripts import lerobot_record

    original = lerobot_record.record_loop

    def take(**kwargs):
        assert not kwargs["events"].get("done")
        kwargs["events"]["done"] = True
        kwargs["control_time_s"] = 0.23
        original(**kwargs)
        kwargs["events"]["_exit_early_triggered"] = True

    monkeypatch.setattr(lerobot_record, "record_loop", take)
    for resume in (False, True):
        request = record.RecordingRequest(
            **args(),
            dataset_repo_id="local/gen3",
            single_task="test",
            reset_time_s=0,
            num_episodes=1,
            resume=resume,
        )
        cfg = record.create_record_config(request)
        events = dict.fromkeys(("exit_early", "stop_recording", "rerecord_episode"), False)
        ds = record.record_with_web_events(cfg, events)
        assert ds.meta.robot_type == "kinova_gen3"
        assert ds.num_episodes == 1 + int(resume)
    data = pq.read_table(next((cfg.dataset.root / "data").rglob("*.parquet"))).to_pylist()
    assert data[0]["observation.state"] == [1, 2, 3, 4, 5, 6, 7, 0.5]
    assert data[0]["action"] == [1, 22, 180, -93, 0, 16, 5, 0.75]
    monkeypatch.setattr(replay.episode_media, "resolve_dataset_dir", lambda _: cfg.dataset.root)
    result = replay.handle_start_replay(
        replay.ReplayRequest(**args(), dataset_repo_id="local/gen3", episode_index=0)
    )
    assert result["success"], result
    replay.replay_thread.join(timeout=3)
    assert not replay.replay_active and not replay.replay_error


def test_gen3_policy_and_vision(rig, tmp_path):
    import draccus

    from lerobot.robots import RobotConfig

    values = args()
    values["gen3"]["wrist"] = True
    cams = {"wrist": {"type": "kinova_gen3_vision", "width": 640, "height": 480, "fps": 30}}
    req = rollout.InferenceRequest(**values, policy_ref="unused", cameras=cams)
    with pytest.raises(ValueError):
        rollout._robot_args(req, str(tmp_path), "", None)
    (tmp_path / "config.json").write_text(
        json.dumps(
            {
                "output_features": {"action": {"shape": [8]}},
                "input_features": {"observation.images.wrist": {"type": "VISUAL", "shape": [3, 480, 640]}},
            }
        )
    )
    cmd = rollout._robot_args(req, str(tmp_path), "", None)
    assert not any("fake-test-password" in arg for arg in cmd)
    assert "--robot.type=kinova_gen3" in cmd
    assert "--robot.command_timeout_s=0.5" in cmd
    cfg = record.create_record_config(
        record.RecordingRequest(**values, dataset_repo_id="local/test", single_task="test", cameras=cams)
    )
    assert cfg.robot.cameras["wrist"].index_or_path == "rtsp://192.0.2.10/color"
    assert draccus.decode(RobotConfig, {"type": "kinova_gen3", "cameras": cams}).cameras["wrist"].fps == 30


def test_input_timeout(rig):
    client, _ = rig
    sent = threading.Event()

    def request(msg):
        if msg[0] == "read":
            return [0.0] * 8
        if msg == ["write", [0.0] * 7, 0.0]:
            sent.set()
        return None

    client.request.side_effect = request
    cfg = gen3.robot_config(gen3.Gen3Settings(motion=True))
    cfg.command_timeout_s = 0.08
    with kinova_gen3.KinovaGen3(cfg) as robot:
        robot.send_action({"joint_id_0.pos": 10.0, "gripper.pos": 0.5})
        assert sent.wait(1)
        assert robot._target is None


def test_browser_address(rig):
    from fastapi.testclient import TestClient

    from lelab.server import app

    client = TestClient(app)
    endpoint = {"ip": "192.0.2.40", "port": 12001}
    assert client.post("/gen3/address", json=endpoint).status_code == 403
    for bad in ({"ip": "invalid"}, {"port": 0}, {"port": 65536}):
        assert client.post("/gen3/address", json=endpoint | bad).status_code == 422
    response = client.post("/gen3/address", json=endpoint | {"password": "fake-test-password"})
    assert response.status_code == 200
    assert "fake-test-password" not in response.text
    settings = gen3.Gen3Settings(**response.json(), motion=True, wrist=True)
    cfg = gen3.robot_config(settings, {"wrist": gen3.vision_config({"width": 640, "height": 480})})
    assert (cfg.ip, cfg.port) == ("192.0.2.40", 12001)
    assert cfg.cameras["wrist"].index_or_path == "rtsp://192.0.2.40/color"
    cmd = gen3.inference_options(settings, {"output_features": {"action": {"shape": [8]}}}, {})
    assert "--robot.ip=192.0.2.40" in cmd and "--robot.port=12001" in cmd
    with pytest.raises(ValueError):
        gen3.robot_config(settings.model_copy(update={"port": 12002}))
    assert gen3.connection_info()["ip"] == "192.0.2.10"
