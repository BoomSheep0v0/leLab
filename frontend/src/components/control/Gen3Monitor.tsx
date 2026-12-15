import { useEffect, useState } from "react";
import { useApi } from "@/contexts/ApiContext";

export default function Gen3Monitor({ wrist }: { wrist: boolean }) {
  const { baseUrl, wsBaseUrl } = useApi();
  const [values, setValues] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    const stream = new WebSocket(wsBaseUrl + "/ws/joint-data");
    let stale: ReturnType<typeof setTimeout>;
    stream.onmessage = ({data}) => {
      const frame = JSON.parse(data);
      if (frame.type !== "joint_update" || frame.joints?.["joint_id_0.pos"] == null) return;
      setValues(frame.joints);
      clearTimeout(stale);
      stale = setTimeout(() => setValues(null), 1500);
    };
    stream.onclose = () => setValues(null);
    return () => { clearTimeout(stale); stream.onclose = null; stream.close(); };
  }, [wsBaseUrl]);
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      <h3 className="text-lg font-medium">Gen3 · measured positions</h3>
      {!values && <p role="status" className="text-amber-300">Waiting for live feedback…</p>}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {Array.from({length: 8}, (_, i) => {
          const val = values?.[i === 7 ? "gripper.pos" : "joint_id_" + i + ".pos"];
          return <div key={i} className="rounded-lg border border-gray-700 bg-gray-900 p-3">
            <p className="text-xs text-gray-400">{i === 7 ? "Gripper" : "Joint " + (i + 1)}</p>
            <div className="text-xl tabular-nums">{val == null ? "—" : i === 7 ? (val * 100).toFixed(1) + "%" : val.toFixed(1) + "°"}</div>
          </div>;
        })}
      </div>
      {wrist && <img className="mx-auto max-h-[48vh] rounded-lg" src={baseUrl + "/gen3/wrist"} alt="Gen3 wrist" />}
    </div>
  );
}
