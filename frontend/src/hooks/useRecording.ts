import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import { useHfAuth } from "@/contexts/HfAuthContext";
import { RobotRecord } from "@/hooks/useRobots";
import { CameraConfig, cameraConfigurationError, serializeCameras } from "@/lib/cameraConfig";
import { useCameraBindings } from "@/hooks/useCameraBindings";
import { ImageFeatures } from "@/lib/checkpointsApi";

/** An existing local dataset that new episodes get appended to. */
export interface AppendTarget {
  dual?: boolean;
  repoId: string;
  numEpisodes: number;
  fps: number;
  imageFeatures: ImageFeatures;
}

/**
 * Owns the recording modal's state and the "start recording" orchestration,
 * shared by the Landing page (new dataset) and the dataset browser (append
 * episodes to the dataset being browsed).
 */
export const useRecording = (selected: RobotRecord | null, records: Record<string, RobotRecord>) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { auth } = useHfAuth();

  const [open, setOpen] = useState(false);
  const [appendTo, setAppendTo] = useState<AppendTarget | null>(null);
  const [datasetName, setDatasetName] = useState("");
  const [singleTask, setSingleTask] = useState("");
  const [numEpisodes, setNumEpisodes] = useState(5);
  const [episodeTimeS, setEpisodeTimeS] = useState(60);
  const [resetTimeS, setResetTimeS] = useState(15);
  const [streamingEncoding, setStreamingEncoding] = useState(true);
  const [dual, setDual] = useState(false);
  const [leftName, setLeftName] = useState("");
  const [rightName, setRightName] = useState("");
  const left = records[leftName] ?? null;
  const right = dual ? records[rightName] ?? null : null;
  const robot = useMemo(() => {
    if (!left || !dual) return left;
    const cameras: CameraConfig[] = [];
    for (const [side, pair] of [["left", left], ["right", right]] as const) {
      for (const cam of pair?.cameras ?? []) {
        // A shared overhead camera is opened once, using the left profile.
        if (cam.device_id && cameras.some((c) => c.device_id === cam.device_id)) continue;
        cameras.push({ ...cam, id: side + "_" + cam.id, name: side + "_" + cam.name });
      }
    }
    return { ...left, name: left.name + " + " + (right?.name ?? ""), cameras };
  }, [left, right, dual]);
  const [refreshed, setRefreshed] = useState<CameraConfig[] | null>(null);
  const cameras = refreshed ?? robot?.cameras ?? [];
  const selectPair = (side: "left" | "right", name: string) => {
    setRefreshed(null);
    if (side === "left") setLeftName(name);
    else setRightName(name);
  };
  const changeMode = (enabled: boolean) => {
    setRefreshed(null);
    setDual(enabled);
  };
  const setup = (enabled: boolean) => {
    changeMode(enabled);
    setLeftName(selected?.name ?? "");
    setRightName("");
  };

  let configError = "";
  if (!left?.is_clean || (dual && !right?.is_clean)) {
    configError = dual ? "Select two calibrated profiles. Each needs a leader and a follower."
      : "Select a calibrated robot profile.";
  } else if (right) {
    const ports = [left.leader_port, left.follower_port, right.leader_port, right.follower_port];
    if (ports.some((port) => !port.trim()) || new Set(ports).size !== 4) {
      configError = "The two profiles must use four distinct serial ports.";
    } else if (left.leader_config === right.leader_config || left.follower_config === right.follower_config) {
      configError = "Each arm needs its own calibration file. Check both profiles in Calibration.";
    } else if (!appendTo && new Set(cameras.map((c) => c.camera_index)).size !== cameras.length) {
      configError = "Two cameras use the same index. Check the camera assignments in Calibration.";
    }
  }
  const profiles = Object.values(records).sort((a, b) => a.name.localeCompare(b.name));

  const releaseStreamsRef = useRef<(() => void) | null>(null);
  // Appending must feed every camera the dataset has, at its resolution, so
  // the robot's cameras are bound to those slots the way inference binds them.
  const cameraBindings = useCameraBindings(
    appendTo?.imageFeatures ?? null,
    robot,
    open && appendTo !== null,
  );

  /** Open the modal to record a brand-new dataset with the robot's cameras. */
  const openForNew = (name: string) => {
    setDatasetName(name);
    setAppendTo(null);
    setup(false);
    setOpen(true);
  };

  /** Open the modal to append episodes, prefilled with the dataset's last task. */
  const openToAppend = (target: AppendTarget, lastTask: string) => {
    setup(!!target.dual);
    setAppendTo(target);
    setSingleTask(lastTask);
    setOpen(true);
  };

  // A bound camera keeps the capture settings the robot gives that device, as
  // in a new recording.
  const captureSettings = (index: number | undefined) => {
    const robotCams = robot?.cameras ?? [];
    const deviceId = cameraBindings.availableCameras.find((c) => c.index === index)?.deviceId;
    const cam =
      (deviceId && robotCams.find((c) => c.device_id === deviceId)) ||
      robotCams.find((c) => c.camera_index === index);
    return {
      ...(cam?.fourcc ? { fourcc: cam.fourcc } : {}),
      ...(cam?.backend ? { backend: cam.backend } : {}),
    };
  };

  const onStart = async () => {
    // Start stays disabled until a calibrated robot is selected.
    if (!robot || configError || (appendTo && !cameraBindings.allBound)) return;
    const cameraError = cameraConfigurationError(robot.cameras ?? []);
    if (cameraError) {
      toast({
        title: "Invalid camera rotation",
        description: `${cameraError} Correct the camera settings in Calibration.`,
        variant: "destructive",
      });
      return;
    }
    if ((!appendTo && !datasetName) || !singleTask) {
      toast({
        title: "Missing dataset details",
        description: appendTo
          ? "Please enter a task description."
          : "Please enter a dataset name and task description.",
        variant: "destructive",
      });
      return;
    }

    // An appended dataset keeps its exact on-disk id: the backend only stamps
    // a timestamp onto new recordings.
    const datasetRepoId = appendTo
      ? appendTo.repoId
      : auth.status === "authenticated"
        ? `${auth.username}/${datasetName}`
        : datasetName;

    if (cameras.length > 0 && releaseStreamsRef.current) {
      console.log("🔓 Releasing camera streams before starting recording...");
      toast({
        title: "Preparing Camera Resources",
        description: `Releasing ${cameras.length} camera stream(s) for recording...`,
      });
      releaseStreamsRef.current();
      await new Promise((resolve) => setTimeout(resolve, 500));
      console.log("✅ Camera streams released, proceeding with recording...");
      toast({
        title: "Camera Resources Ready",
        description:
          "Camera streams released successfully. Starting recording...",
      });
    }

    const cameraDict = appendTo
      ? Object.fromEntries(
          Object.entries(cameraBindings.toCameraDict(appendTo.fps)).map(([name, cam]) => [
            name,
            { ...cam, ...captureSettings(cam.camera_index) },
          ]),
        )
      : serializeCameras(cameras);

    const recordingConfig = {
      arm_mode: dual ? "dual" : "single",
      ...(right && { right_arm: {
        leader_port: right.leader_port,
        follower_port: right.follower_port,
        leader_config: right.leader_config,
        follower_config: right.follower_config,
      } }),
      leader_port: robot.leader_port,
      follower_port: robot.follower_port,
      leader_config: robot.leader_config,
      follower_config: robot.follower_config,
      dataset_repo_id: datasetRepoId,
      single_task: singleTask,
      num_episodes: numEpisodes,
      episode_time_s: episodeTimeS,
      reset_time_s: resetTimeS,
      // LeRobot refuses to append frames at a different rate than the dataset's.
      fps: appendTo ? appendTo.fps : 30,
      video: true,
      push_to_hub: false,
      resume: appendTo !== null,
      streaming_encoding: streamingEncoding,
      cameras: cameraDict,
    };

    setOpen(false);
    navigate("/recording", { state: { recordingConfig } });
  };

  return {
    openForNew,
    openToAppend,
    modalProps: {
      open,
      onOpenChange: setOpen,
      robot,
      appendTo,
      cameraBindings,
      datasetName,
      setDatasetName,
      singleTask,
      setSingleTask,
      numEpisodes,
      setNumEpisodes,
      episodeTimeS,
      setEpisodeTimeS,
      resetTimeS,
      setResetTimeS,
      streamingEncoding,
      setStreamingEncoding,
      cameras,
      setCameras: setRefreshed,
      arms: { dual, changeMode, leftName, rightName, profiles, selectPair, configError },
      onStart,
      releaseStreamsRef,
    },
  };
};
