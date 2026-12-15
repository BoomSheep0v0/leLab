import type { RobotRecord } from "@/hooks/useRobots";
import type { CameraConfig } from "./cameraConfig";

export function pairError(left: RobotRecord | null, right: RobotRecord | null) {
  if (!left?.is_clean || !right?.is_clean) return "Select two calibrated profiles, each with a leader and a follower.";
  const ports = [left.leader_port, left.follower_port, right.leader_port, right.follower_port];
  if (ports.some((port) => !port.trim()) || new Set(ports).size !== 4) return "Use four distinct serial ports.";
  if (left.leader_config === right.leader_config || left.follower_config === right.follower_config)
    return "Use separate left and right calibration files.";
  return "";
}

export function pairedRobot(left: RobotRecord, right: RobotRecord): RobotRecord {
  const cameras: CameraConfig[] = [];
  for (const [side, pair] of [["left", left], ["right", right]] as const) {
    for (const cam of pair.cameras ?? []) {
      if (cam.device_id && cameras.some((c) => c.device_id === cam.device_id)) continue;
      cameras.push({
        ...cam, id: side + "_" + cam.id, name: side + "_" + cam.name,
        reference: { profile: pair.name, camera: cam.name },
      });
    }
  }
  return { ...left, is_clean: !pairError(left, right), name: left.name + " + " + right.name, cameras, right };
}

export function followerRequest(robot: RobotRecord) {
  const { follower_port, follower_config, right } = robot;
  if (robot.gen3) return {
    follower_port: "", follower_config: "", arm_mode: "kinova_gen3" as const,
    gen3: { ...robot.gen3, motion: true },
  };
  return {
    follower_port, follower_config,
    ...(right && { arm_mode: "dual" as const,
      right_arm: { follower_port: right.follower_port, follower_config: right.follower_config } }),
  };
}
