import type { RobotRecord } from "@/hooks/useRobots";
import type { ImageFeatures } from "./checkpointsApi";

export interface Gen3Options {
  speed: number;
  wrist: boolean;
  ip?: string;
  port?: number;
  username?: string;
  address_token?: string;
}
export const defaultGen3: Gen3Options = { speed: 5, wrist: false };

export function asGen3(profile: RobotRecord | null, gen3: Gen3Options): RobotRecord {
  return {
    name: profile?.name ?? "Kinova Gen3", is_clean: true,
    leader_port: profile?.leader_port ?? "", leader_config: profile?.leader_config ?? "",
    follower_port: "", follower_config: "", cameras: profile?.cameras ?? [], gen3,
  };
}

export function confirmMotion(options: Gen3Options, operation: string) {
  const address = options.ip ? " (" + options.ip + ":" + options.port + ")" : "";
  return window.confirm(operation + " will move the Gen3" + address + " and gripper. Joint limit: " + options.speed +
    "°/s. Check the initial pose, clear the work area and keep the physical stop within reach. Continue?");
}

export const wristCamera = (width = 640, height = 480, fps = 30) =>
  ({ type: "kinova_gen3_vision", width, height, fps });

export function externalFeatures(features: ImageFeatures, robot: RobotRecord | null) {
  if (!robot?.gen3?.wrist) return features;
  return Object.fromEntries(Object.entries(features).filter(([name]) => name !== "wrist"));
}
