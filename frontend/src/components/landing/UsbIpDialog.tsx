import { useState } from "react";
import { Check, Loader2, Usb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useApi } from "@/contexts/ApiContext";
import { ApiError, apiRequest } from "@/lib/apiClient";

type Device = { busid: string; description: string; attached: boolean | null };
type Listing = { devices: Device[]; warning: string | null };
const storageKey = "lelab.usbip.host";

export default function UsbIpDialog() {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [ip, setIp] = useState(() => localStorage.getItem(storageKey) ?? "");
  const [listing, setListing] = useState<Listing | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const host = ip.trim();

  async function run(busid?: string) {
    if (pending || !host) return;
    setPending(busid ?? "list");
    setError("");
    try {
      if (busid) {
        await apiRequest(baseUrl, fetchWithHeaders, "/usbip/attach", {
          method: "POST", body: { host, busid }, action: "Attach",
        });
        setListing(prev => prev && ({
          ...prev,
          warning: prev.devices.some(d => d.busid !== busid && d.attached === null) ? prev.warning : null,
          devices: prev.devices.map(d => d.busid === busid ? { ...d, attached: true } : d),
        }));
      } else {
        setListing(null);
        const result = await apiRequest<Listing>(baseUrl, fetchWithHeaders, "/usbip/list", {
          method: "POST", body: { host }, action: "List devices",
        });
        setListing(result);
        localStorage.setItem(storageKey, host);
      }
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422
        ? "Enter a private IPv4 address, for example 192.168.1.42."
        : e instanceof Error ? e.message : "USB/IP request failed.");
    } finally {
      setPending(null);
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          title="USB/IP devices"
          className="h-8 shrink-0 gap-1.5 border-sky-600 bg-sky-950 px-2 text-sky-100 hover:bg-sky-800 hover:text-white"
        >
          <Usb aria-hidden="true" />USB 共享
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto bg-zinc-950 text-white border-zinc-800">
        <DialogHeader>
          <DialogTitle>USB/IP devices</DialogTitle>
          <DialogDescription>Attach shared USB devices from a trusted Raspberry Pi to the LeLab server.</DialogDescription>
        </DialogHeader>
        <form onSubmit={e => { e.preventDefault(); void run(); }}>
          <label htmlFor="usbip-host" className="text-sm font-medium">Raspberry Pi IP address</label>
          <div className="mt-2 flex gap-2">
            <Input id="usbip-host" className="bg-zinc-900 border-zinc-700" value={ip}
              placeholder="192.168.1.42" disabled={!!pending}
              onChange={e => { setIp(e.target.value); setListing(null); setError(""); }} />
            <Button type="submit" disabled={!host || !!pending}>
              {pending === "list" && <Loader2 className="animate-spin" />}
              {listing ? "Refresh" : "List devices"}
            </Button>
          </div>
        </form>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        {listing?.warning && <p role="alert" className="text-sm text-amber-400">{listing.warning}</p>}
        {listing?.devices.some(d => !d.attached) && (
          <p role="status" className="text-sm text-sky-200">
            {pending && pending !== "list"
              ? "正在检查并挂载设备。请查看启动 LeLab 的终端，如有 sudo 提示，请在终端输入密码。"
              : "挂载可能需要在启动 LeLab 的终端输入 sudo 密码。"}
          </p>
        )}
        {listing && <div aria-live="polite" className="divide-y divide-zinc-800">
          {!listing.devices.length && <p className="text-sm text-zinc-400">No shared devices found.</p>}
          {listing.devices.map(d => (
            <div key={d.busid} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm">{d.description}</p>
                <p className="font-mono text-xs text-zinc-400">Bus ID {d.busid}</p>
              </div>
              {d.attached ? (
                <span className="flex items-center gap-1 text-sm text-emerald-400"><Check size={16} />Attached</span>
              ) : (
                <Button size="sm" disabled={!!pending} onClick={() => void run(d.busid)}>
                  {pending === d.busid && <Loader2 className="animate-spin" />}Attach
                </Button>
              )}
            </div>
          ))}
        </div>}
      </DialogContent>
    </Dialog>
  );
}
