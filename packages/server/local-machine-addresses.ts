/**
 * This computer's own network-interface IP addresses (non-loopback).
 *
 * Owner 2026-12-29: live-app review should accept `http://<本机 IP>:<port>`
 * as well as localhost — the proxy still binds 127.0.0.1, so only a target
 * served by this machine is allowed; other LAN hosts stay rejected.
 */
import { networkInterfaces } from "node:os";

export function localMachineAddresses(): string[] {
	const addresses = new Set<string>();
	for (const entries of Object.values(networkInterfaces())) {
		for (const entry of entries ?? []) {
			if (entry.internal) continue;
			if (entry.family === "IPv4" || entry.family === "IPv6") addresses.add(entry.address);
		}
	}
	return [...addresses];
}
