<h1 align="center">🦾 LeLab</h1>

<p align="center">
  <b>The official graphical interface for <a href="https://github.com/huggingface/lerobot">LeRobot</a>.</b>
</p>

<div align="center">

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://github.com/huggingface/leLab/blob/main/LICENSE)
[![HF Space](https://img.shields.io/badge/🤗-Open%20in%20Spaces-yellow)](https://huggingface.co/spaces/lerobot/LeLab)
[![Discord](https://img.shields.io/badge/Discord-Join_Us-5865F2?style=flat&logo=discord&logoColor=white)](https://discord.gg/q8Dzzpym3f)

</div>

**LeLab** is a web app that puts the full LeRobot workflow — calibrate, teleoperate, record, train, replay — into a single browser UI. Plug in your arm, open the app, and go. No CLI gymnastics, no keyboard prompts.

🤗 A web-native front door to LeRobot, designed so newcomers can get from "unboxing" to "training their first policy" in minutes.

🤗 Install and run everything with a single command.

## Quick Start

Grab the one-liner from the [LeLab Space](https://huggingface.co/spaces/lerobot/LeLab) — it installs and runs LeLab + LeRobot in a single command.

A page will automatically open in your browser and you are ready to go.

## What you can do

<div align="center">
  <table>
    <tr>
      <td>🎯 <b>Calibrate</b></td>
      <td>Guided web flow for both arms — no keyboard prompts.</td>
    </tr>
    <tr>
      <td>🕹️ <b>Teleoperate</b></td>
      <td>Move the leader, the follower mirrors it. Live joint streaming.</td>
    </tr>
    <tr>
      <td>📹 <b>Record</b></td>
      <td>Capture episodes into a LeRobotDataset, with cameras.</td>
    </tr>
    <tr>
      <td>🔎 <b>Browse</b></td>
      <td>Watch the episodes of a dataset on disk — every camera, frame by frame, with a joint-motion trace. No upload required.</td>
    </tr>
    <tr>
      <td>🧠 <b>Train</b></td>
      <td>Kick off a LeRobot training job, watch logs live.</td>
    </tr>
    <tr>
      <td>🤖 <b>Run inference</b></td>
      <td>Execute a trained policy on the follower.</td>
    </tr>
    <tr>
      <td>⏪ <b>Replay</b></td>
      <td>Re-run any recorded episode.</td>
    </tr>
    <tr>
      <td>☁️ <b>Upload</b></td>
      <td>Push your dataset to the <a href="https://huggingface.co/">Hugging Face Hub</a> in one click.</td>
    </tr>
  </table>
</div>

## Kinova Gen3 (seven axes plus gripper)

Use the local LeRobot checkout with its Kinova integration and the isolated Kortex interpreter.
From the LeRobot root, start the server in Bash. Enter the device address on Home after starting LeLab.

```bash
conda activate lerobot
export KORTEX_PYTHON="$PWD/kinova/.venv/bin/python"
export KINOVA_USER=admin
read -rsp 'Kortex password: ' KINOVA_PASSWORD
export KINOVA_PASSWORD
lelab
unset KINOVA_PASSWORD
```

The server never returns the Kortex password to the browser. Keep the service private. Local users able to access the
LeLab server can submit device requests. On a shared machine restrict access to the device and service
before starting a session with credentials.

Select **Gen3** on Home. Enter **Robot IP** and **TCP port**, then choose **Apply address**. The defaults are
192.168.1.10 and 10000, optionally set by KINOVA_IP and KINOVA_PORT. For a different endpoint,
confirm the Kortex password once. A session token binds the new address and port to this server.
Reapply after restarting the server. The setting applies to subsequent Gen3 sessions in this tab.
The integrated wrist stream uses the selected IP with its own RTSP port.
**Monitor only** reads measured angles in degrees and gripper position without a leader or motion commands.
The optional wrist stream configures the integrated vision module and opens its color RTSP feed.
Opening the monitor connects to hardware. Stop the monitor before starting another session.

For demonstrations select or create a profile and configure its SO-101 leader and optional USB cameras.
Only the leader needs calibration. The Gen3 uses factory calibration. Leave the external camera name
`wrist` free when using the integrated camera. New recordings use 640 × 480 at 30 FPS for that stream.
Append and inference bind a feature named `wrist` to the integrated camera if enabled and otherwise
offer normal external camera bindings. For other camera names use the external bindings.

Teleoperation and recording use the Gen3 SO-101 mapping. Check the starting pose, axis directions and
offsets before allowing motion. The preparation and reset phases also follow the leader.
The initial joint command limit is 5 degrees per second. It is configurable up to 20 in the UI.
A software limit on joint speeds does not restrict tool velocity or detect collisions.
The tracker attempts a zero-speed command after 0.5 s without a fresh target while feedback is running.
This cannot stop motion if the transport is blocked. Keep a physical stop available.

Replay and inference need no leader. Use Gen3 episodes and checkpoints with eight values ordered as
joint_id_0.pos through joint_id_6.pos (degrees), then gripper.pos (0 to 1). Verify ordering for checkpoints
without joint names. Use the existing workflow for dataset editing, upload and training.

## Single and dual SO-101 workflows

In Calibration, save a profile for each leader/follower pair. Give each device a separate calibration file.
Choose Record → Single arm or Dual arm. For dual recording, assign the left and right profiles and check the four ports before starting.
The arms follow the leaders during the preparation countdown, too.

Dual mode writes one `bi_so_follower` dataset with left then right state and action values (six per side).
Camera names start with `left_` or `right_`. A shared browser camera with the same device ID uses the left profile once.
Use Record more to append in the original mode. Select the same physical sides each time.
Select Dual arm on Home and use the two profile selectors to create or select each pair.
Open each side's settings for port discovery, leader/follower calibration, camera rotation and reference images.
The browser remembers the selection. Check the left and right assignments before each session.
Recording can override this selection for one session. Return to Home to change the pair used by other tools.

Teleoperate both arms shows two live joint views and optional camera previews.
In the dataset browser use Play on the selected pair to replay a dual episode.
Training, browsing, editing and upload use the normal dataset workflow.
For inference, select a dual checkpoint with 12 actions and bind the expected cameras.
Replay and inference use only the two followers. Each side still needs a complete saved profile.
The two arms share a control loop with sequential serial operations. The 3D views show joint motion
independently and do not model the relative placement of the arms or detect collisions.

## Camera rotation

If a camera is mounted upside down or sideways, select its **Rotation** in the camera setup on the Calibration page.
Choose 0°, 90°, 180°, or 270° clockwise. For an upside-down wrist camera, choose 180°.

LeLab saves the rotation for each camera. Setup and teleoperation previews, recorded frames, and inference use the selected rotation.
Profiles without a rotation setting use 0°.

The resolution setting describes the camera's capture resolution. A 90° or 270° rotation swaps the output dimensions.
For example, a 640 × 480 capture becomes a 480 × 640 observation. The preview shows the complete rotated frame.

Before inference, select the same rotation used for the training dataset. Check it again if you change the camera binding.
Checkpoint image dimensions do not establish image orientation. For example, 0° and 180° have the same dimensions.
The setting applies to new observations; it does not change existing recordings or checkpoints.

## Resources

- **[LeRobot](https://github.com/huggingface/lerobot):** the underlying library — go here for everything beyond the UI.
- **[LeLab Space](https://huggingface.co/spaces/lerobot/LeLab):** try the UI in your browser.
- **[Discord](https://discord.gg/q8Dzzpym3f):** chat with the LeRobot community.
- **[CLAUDE.md](CLAUDE.md):** architecture rundown for contributors.

## Contribute

PRs welcome. Hot-reload mode for working on the code:

```bash
lelab --dev
```

Vite on `:8080`, uvicorn `--reload` on `:8000`. Installing LeLab builds the frontend bundle, so PRs never include `frontend/dist`.

<div align="center">
<sub>Originally hacked together by <a href="https://www.linkedin.com/posts/nicolas-rabault-_lerobot-hackathon-lerobot-ugcPost-7341065019368828930-jTnl/">Team LeLab at the 2025 LeRobot Worldwide Hackathon 🏆</a>, now maintained by the <a href="https://huggingface.co/lerobot">LeRobot</a> team at <a href="https://huggingface.co">Hugging Face</a> with ❤️</sub>
</div>
