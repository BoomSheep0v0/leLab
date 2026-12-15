import { useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import type { Gen3Options } from "@/lib/gen3";

interface Props {
  defaults: { ip: string; port: number; password_set: boolean };
  options: Gen3Options;
  update: (value: Gen3Options) => void;
  editing: (value: boolean) => void;
}

export default function Gen3Address({ defaults, options, update, editing }: Props) {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [ip, setIp] = useState(options.ip ?? defaults.ip);
  const [port, setPort] = useState(String(options.port ?? defaults.port));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const custom = ip.trim() !== defaults.ip || Number(port) !== defaults.port;
  const changed = ip !== (options.ip ?? defaults.ip) || port !== String(options.port ?? defaults.port);
  const inputClass = "mt-1 w-full rounded border border-gray-600 bg-gray-950 px-2 py-1.5 font-mono text-sm text-white";
  const reset = () => {
    setIp(options.ip ?? defaults.ip);
    setPort(String(options.port ?? defaults.port));
    setConfirm(false);
    setError("");
    editing(false);
  };

  return (
    <form className="space-y-2" onChange={() => { setError(""); editing(true); }}
      onSubmit={async (event) => {
        event.preventDefault();
        const address = ip.trim();
        const parts = address.split(".");
        if (parts.length !== 4 || !parts.every((n) => /^(0|[1-9][0-9]{0,2})$/.test(n) && Number(n) <= 255)) {
          setError("Enter an IPv4 address such as 192.168.1.10.");
          return;
        }
        if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
          setError("Use a TCP port from 1 to 65535.");
          return;
        }
        if (custom && !confirm) { setConfirm(true); return; }
        const password = new FormData(event.currentTarget).get("password");
        setSaving(true);
        try {
          const response = await fetchWithHeaders(baseUrl + "/gen3/address", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ip: address, port: Number(port), password: password ?? "" }),
          });
          if (!response.ok) {
            setError(response.status === 403 ? "Check the Kortex password used to start LeLab." : "Check the address and port.");
            return;
          }
          const saved = await response.json();
          update({ ...options, ip: saved.ip, port: saved.port, address_token: saved.address_token });
          setIp(saved.ip);
          setPort(String(saved.port));
          setConfirm(false);
          editing(false);
          setError("");
        } catch {
          setError("Could not save the robot address. Check the LeLab connection.");
        } finally {
          setSaving(false);
        }
      }}>
      <fieldset className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2" disabled={saving}>
        <label>Robot IP
          <input className={inputClass} value={ip} inputMode="decimal" required
            onChange={(e) => { setIp(e.target.value); setConfirm(false); }} />
        </label>
        <label>TCP port
          <input className={inputClass} value={port} inputMode="numeric" required
            onChange={(e) => { setPort(e.target.value); setConfirm(false); }} />
        </label>
      </fieldset>
      {confirm && custom && (
        <label className="block text-xs text-gray-300">Confirm the Kortex password for this address
          <input className={inputClass} name="password" type="password" required autoFocus autoComplete="off" />
        </label>
      )}
      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-gray-400">{changed ? "Unsaved changes" : "Current session"}</span>
        <div className="flex gap-3">
          <button type="button" disabled={saving} onClick={reset}>Cancel</button>
          <button type="submit" disabled={saving || (custom && !defaults.password_set)}
            className="rounded bg-blue-600 px-3 py-1.5 font-medium disabled:opacity-50">
            {saving ? "Saving…" : confirm ? "Confirm address" : "Apply address"}
          </button>
        </div>
      </div>
    </form>
  );
}
