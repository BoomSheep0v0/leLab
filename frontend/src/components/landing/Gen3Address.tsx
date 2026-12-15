import { useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import type { Gen3Options } from "@/lib/gen3";

export interface Gen3Connection {
  ip: string;
  port: number;
  user: string;
  password_set: boolean;
  sdk_configured: boolean;
}

interface Props {
  defaults: Gen3Connection;
  options: Gen3Options;
  update: (value: Gen3Options) => void;
  editing: (value: boolean) => void;
  onSaved: (value: Gen3Connection) => void;
}

export default function Gen3Address({ defaults, options, update, editing, onSaved }: Props) {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [ip, setIp] = useState(options.ip ?? defaults.ip);
  const [port, setPort] = useState(String(options.port ?? defaults.port));
  const [username, setUsername] = useState(options.username ?? defaults.user);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const needsPassword = !defaults.password_set || ip.trim() !== defaults.ip ||
    Number(port) !== defaults.port || username.trim() !== defaults.user;
  const inputClass = "mt-1 w-full rounded border border-gray-600 bg-gray-950 px-2 py-1.5 font-mono text-sm text-white";

  return (
    <form className="space-y-2" onChange={() => { setError(""); setDirty(true); editing(true); }}
      onReset={() => {
        setIp(options.ip ?? defaults.ip);
        setPort(String(options.port ?? defaults.port));
        setUsername(options.username ?? defaults.user);
        setError("");
        setDirty(false);
        editing(false);
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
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
        if (!username.trim()) {
          setError("Enter the Kortex username.");
          return;
        }
        const password = new FormData(form).get("password");
        setSaving(true);
        try {
          const response = await fetchWithHeaders(baseUrl + "/gen3/address", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ip: address, port: Number(port), username: username.trim(),
              password: password ?? "", address_token: options.address_token,
            }),
          });
          if (!response.ok) {
            setError(response.status === 403 ? "Enter the password for this robot and user." : "Check the IP, port and username.");
            return;
          }
          const saved = await response.json();
          const passwordField = form.elements.namedItem("password") as HTMLInputElement;
          passwordField.value = "";
          onSaved({ ...defaults, ip: saved.ip, port: saved.port, user: saved.username, password_set: true });
          update({ ...options, ip: saved.ip, port: saved.port, username: saved.username, address_token: saved.address_token });
          setIp(saved.ip);
          setPort(String(saved.port));
          setUsername(saved.username);
          setDirty(false);
          editing(false);
          setError("");
        } catch {
          setError("Could not apply the Gen3 settings. Check the LeLab connection.");
        } finally {
          setSaving(false);
        }
      }}>
      <fieldset className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2" disabled={saving}>
        <label>Robot IP
          <input className={inputClass} value={ip} inputMode="decimal" required
            onChange={(event) => setIp(event.target.value)} />
        </label>
        <label>TCP port
          <input className={inputClass} value={port} inputMode="numeric" required
            onChange={(event) => setPort(event.target.value)} />
        </label>
        <div className="col-span-2 grid gap-2 sm:grid-cols-2">
          <label>Kortex username
            <input className={inputClass} name="username" value={username} required autoComplete="username"
              onChange={(event) => setUsername(event.target.value)} />
          </label>
          <label>Kortex password
            <input className={inputClass} name="password" type="password" required={needsPassword}
              placeholder={needsPassword ? "Enter password" : "••••••••"} autoComplete="off" />
          </label>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span role="status" className="text-gray-400">
          {dirty ? "Unsaved changes" : needsPassword ? "Enter your Kortex credentials" : "Ready for this session"}
        </span>
        <div className="flex shrink-0 gap-3">
          <button type="reset" disabled={saving}>Cancel</button>
          <button type="submit" disabled={saving}
            className="rounded bg-blue-600 px-3 py-1.5 font-medium disabled:opacity-50">
            {saving ? "Applying…" : "Apply settings"}
          </button>
        </div>
      </div>
    </form>
  );
}
