// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { useRecording } from "./useRecording";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", () => ({ useNavigate: () => navigate }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/contexts/HfAuthContext", () => ({ useHfAuth: () => ({ auth: { status: "anonymous" } }) }));
vi.mock("@/hooks/useCameraBindings", () => ({ useCameraBindings: () => ({ allBound: true }) }));

const profile = (name: string, index: number) => ({
  name, is_clean: true, leader_port: "l" + name, follower_port: "f" + name,
  leader_config: "l" + name + ".json", follower_config: "f" + name + ".json",
  cameras: [{ name: "wrist", type: "opencv", camera_index: index, device_id: name, id: "1", width: 640, height: 480 }],
});

test("recording sends two distinct profiles and restores single-arm defaults", async () => {
  const records = { a: profile("a", 0), b: profile("b", 1) };
  let session!: ReturnType<typeof useRecording>;
  function Harness() {
    session = useRecording(records.a, records);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Harness />));
  act(() => session.openForNew("demo"));
  act(() => {
    session.modalProps.setSingleTask("pass");
    session.modalProps.arms.changeMode(true);
    session.modalProps.arms.selectPair("right", "a");
  });
  expect(session.modalProps.arms.configError).toContain("four distinct");
  await session.modalProps.onStart();
  expect(navigate).not.toHaveBeenCalled();
  act(() => session.modalProps.arms.selectPair("right", "b"));
  expect(session.modalProps.cameras.map((cam) => cam.reference)).toEqual([
    { profile: "a", camera: "wrist" }, { profile: "b", camera: "wrist" },
  ]);
  await act(async () => session.modalProps.onStart());
  const payload = () => navigate.mock.lastCall?.[1].state.recordingConfig;
  expect(payload()).toMatchObject({ arm_mode: "dual", leader_port: "la", right_arm: { leader_port: "lb" } });
  expect(Object.keys(payload().cameras)).toEqual(["left_wrist", "right_wrist"]);
  act(() => session.openForNew("single"));
  await act(async () => session.modalProps.onStart());
  expect(payload().arm_mode).toBe("single");
  expect(payload().right_arm).toBeUndefined();
  expect(Object.keys(payload().cameras)).toEqual(["wrist"]);
  act(() => root.unmount());
});

test("Gen3 uses a leader-only profile and explicitly confirms motion", async () => {
  const leader = { ...profile("a", 0), follower_config: "", follower_port: "", is_clean: false, cameras: [] };
  const records = { a: leader };
  const options = { speed: 2, wrist: true };
  let session!: ReturnType<typeof useRecording>;
  function Harness() {
    session = useRecording(leader, records, "previousRight", options);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  navigate.mockClear();
  try {
    await act(async () => root.render(<Harness />));
    act(() => session.openForNew("gen3"));
    act(() => session.modalProps.setSingleTask("pass"));
    expect(session.modalProps.arms.configError).toBe("");
    await act(async () => session.modalProps.onStart());
    expect(navigate).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => session.modalProps.onStart());
    const payload = navigate.mock.lastCall?.[1].state.recordingConfig;
    expect(payload).toMatchObject({
      arm_mode: "kinova_gen3", gen3: { speed: 2, motion: true, wrist: true },
      leader_port: "la", cameras: { wrist: { type: "kinova_gen3_vision", fps: 30 } },
    });
    expect(payload.right_arm).toBeUndefined();
  } finally {
    confirm.mockRestore();
    act(() => root.unmount());
  }
});
