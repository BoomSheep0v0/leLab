import { useEffect, useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import type { RobotRecord } from "@/hooks/useRobots";
import type { Gen3Options } from "@/lib/gen3";
import Gen3Address from "./Gen3Address";
import RobotSelector from "./RobotSelector";

type Connection = {
  ip: string; port: number; sdk_configured: boolean; password_set: boolean;
};

interface Props {
  options: Gen3Options;
  update: (options: Gen3Options) => void;
  profile: RobotRecord | null;
  names: string[];
  loading: boolean;
  select: (name: string) => void;
  create: (name: string) => Promise<boolean>;
  configure: (name: string) => void;
  start: (monitor: boolean) => Promise<void>;
}

export default function Gen3Panel({ options, update, profile, names, loading, select, create, configure, start }: Props) {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [target, setTarget] = useState<Connection | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchWithHeaders(baseUrl + "/gen3/settings", {signal: controller.signal})
      .then((r) => { if (!r.ok) throw Error(); return r.json(); })
      .then(setTarget)
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [baseUrl, fetchWithHeaders]);
  const ready = !editing && target?.sdk_configured && target.password_set;
  const launch = async (monitor: boolean) => {
    setBusy(true);
    try { await start(monitor); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 rounded-lg border border-gray-700 bg-gray-800 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong>Kinova Gen3 · 7 axes</strong>
        <span className="font-mono text-gray-300">{target ? (options.ip ?? target.ip) + ":" + (options.port ?? target.port) : failed ? "Settings unavailable" : "Loading…"}</span>
      </div>
      {target && <Gen3Address defaults={target} options={options} update={update} editing={setEditing} />}
      {target && (!target.sdk_configured || !target.password_set) && <p className="text-amber-300">Set {[
        !target.sdk_configured && "KORTEX_PYTHON", !target.password_set && "KINOVA_PASSWORD",
      ].filter(Boolean).join(" and ")} before starting LeLab.</p>}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={options.wrist} onChange={(event) => update({...options,wrist:event.target.checked})} />
        Integrated wrist camera · 640 × 480
      </label>
      <label className="flex items-center justify-between gap-3">
        Joint speed limit
        <select className="rounded border border-gray-600 bg-gray-900 p-1" value={options.speed}
          onChange={(event) => update({...options,speed:Number(event.target.value)})}>
          {[1, 2, 5, 10, 15, 20].map(speed => <option key={speed} value={speed}>{speed}°/s</option>)}
        </select>
      </label>
      <div className="space-y-1 border-t border-gray-700 pt-2">
        <div className="text-xs text-gray-300">SO-101 leader and external cameras</div>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><RobotSelector selectedName={profile?.name ?? null}
            availableNames={names} onSelect={select} onCreateNew={create} isLoading={loading} /></div>
          {profile && <button className="text-blue-300" onClick={() => configure(profile.name)}>Configure</button>}
        </div>
        <p className="text-xs text-gray-400">{profile?.leader_port && profile.leader_config
          ? profile.leader_port + " · " + profile.leader_config
          : "A calibrated leader is needed only for teleoperation and demonstrations."}</p>
      </div>
      <div className="flex gap-2">
        <button className="flex-1 rounded bg-gray-700 py-2 disabled:opacity-40" disabled={busy || !ready}
          onClick={() => launch(true)}>Monitor only</button>
        <button className="flex-1 rounded bg-amber-400 py-2 font-medium text-black disabled:opacity-40"
          disabled={busy || !ready || !profile?.leader_port || !profile.leader_config}
          onClick={() => launch(false)}>Teleoperate</button>
      </div>
    </div>
  );
}
