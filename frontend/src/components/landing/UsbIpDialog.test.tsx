// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import UsbIpDialog from "./UsbIpDialog";

const fetchWithHeaders = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/ApiContext", () => ({
  useApi: () => ({ baseUrl: "http://api", fetchWithHeaders }),
}));

test("attaches a listed device and clears stale devices when the host changes", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent === label);
    expect(button).toBeDefined();
    await act(async () => button?.click());
  };
  const enter = async (ip: string) => {
    const input = document.querySelector("#usbip-host");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, ip);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    fetchWithHeaders.mockResolvedValueOnce(Response.json({
      devices: [{ busid: "1-2", description: "Serial adapter", attached: false }], warning: null,
    })).mockResolvedValueOnce(Response.json({ status: "attached" }));
    await act(async () => root.render(<UsbIpDialog />));
    await click("USB 共享");
    await enter("192.168.1.42");
    await click("List devices");
    expect(document.body.textContent).toContain("Serial adapter");
    await click("Attach");
    expect(fetchWithHeaders).toHaveBeenLastCalledWith("http://api/usbip/attach", expect.objectContaining({
      method: "POST", body: JSON.stringify({ host: "192.168.1.42", busid: "1-2" }),
    }));
    expect(document.body.textContent).toContain("Attached");
    await enter("192.168.1.43");
    expect(document.body.textContent).not.toContain("Serial adapter");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
  }
});
