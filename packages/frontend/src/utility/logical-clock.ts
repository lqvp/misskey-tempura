/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ClientStorageLogicalClock } from '@@/js/client-storage.js';
import { genId } from '@/utility/id.js';
import { miLocalStorage } from '@/local-storage.js';

const LEGACY_DEVICE_ID = 'legacy';
let memoryDeviceId: string | null = null;
let memoryCounter = 0;

function cloneVersions(versions: Record<string, number> | undefined): Record<string, number> {
	return Object.fromEntries(Object.entries(versions ?? {}).filter(([, counter]) => Number.isFinite(counter) && counter >= 0));
}

export function getClientDeviceId(): string {
	try {
		const stored = miLocalStorage.getItem('clientDeviceId');
		if (stored != null && stored !== '') return stored;
	} catch {
		// fall through to memory-backed identity
	}
	if (memoryDeviceId != null) return memoryDeviceId;

	const deviceId = genId();
	memoryDeviceId = deviceId;
	try {
		miLocalStorage.setItem('clientDeviceId', deviceId);
	} catch {
		// memory-backed identity is enough for this browsing context
	}
	return deviceId;
}

function readCounter(): number {
	try {
		const raw = miLocalStorage.getItem('clientLogicalClockCounter');
		const parsed = raw == null ? 0 : Number.parseInt(raw, 10);
		if (Number.isFinite(parsed) && parsed >= 0) return Math.max(parsed, memoryCounter);
	} catch {
		// use memory fallback
	}
	return memoryCounter;
}

function writeCounter(counter: number): void {
	memoryCounter = Math.max(memoryCounter, counter);
	try {
		miLocalStorage.setItem('clientLogicalClockCounter', String(counter));
	} catch {
		// memory fallback remains monotonic within this context
	}
}

export function legacyLogicalClock(updatedAt: number): ClientStorageLogicalClock {
	const counter = Math.max(0, Math.floor(updatedAt));
	return {
		deviceId: LEGACY_DEVICE_ID,
		counter,
		wallTime: updatedAt,
		versions: { [LEGACY_DEVICE_ID]: counter },
	};
}

export function normalizeLogicalClock(clock: ClientStorageLogicalClock | undefined, updatedAt: number): ClientStorageLogicalClock {
	if (clock == null || typeof clock.deviceId !== 'string' || !Number.isFinite(clock.counter)) {
		return legacyLogicalClock(updatedAt);
	}
	const versions = cloneVersions(clock.versions);
	if (versions[clock.deviceId] == null || versions[clock.deviceId] < clock.counter) {
		versions[clock.deviceId] = Math.floor(clock.counter);
	}
	return {
		deviceId: clock.deviceId,
		counter: Math.floor(clock.counter),
		wallTime: Number.isFinite(clock.wallTime) ? clock.wallTime : updatedAt,
		versions,
	};
}

export function nextLogicalClock(previous?: ClientStorageLogicalClock, updatedAt = Date.now()): ClientStorageLogicalClock {
	const deviceId = getClientDeviceId();
	const versions = previous == null ? {} : cloneVersions(normalizeLogicalClock(previous, updatedAt).versions);
	const counter = Math.max(readCounter(), versions[deviceId] ?? 0) + 1;
	versions[deviceId] = counter;
	writeCounter(counter);
	return {
		deviceId,
		counter,
		wallTime: updatedAt,
		versions,
	};
}

function compareVersionVectors(a: Record<string, number>, b: Record<string, number>): 'before' | 'after' | 'equal' | 'concurrent' {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	let aGreater = false;
	let bGreater = false;
	for (const key of keys) {
		const av = a[key] ?? 0;
		const bv = b[key] ?? 0;
		if (av > bv) aGreater = true;
		if (bv > av) bGreater = true;
		if (aGreater && bGreater) return 'concurrent';
	}
	if (aGreater) return 'after';
	if (bGreater) return 'before';
	return 'equal';
}

/**
 * Returns a deterministic total order. Concurrent writes cannot be ordered by
 * physical time without depending on clock skew, so device ids are the final tie-breaker.
 */
export function compareLogicalClocks(
	a: ClientStorageLogicalClock | undefined,
	b: ClientStorageLogicalClock | undefined,
	aUpdatedAt: number,
	bUpdatedAt: number,
): number {
	const left = normalizeLogicalClock(a, aUpdatedAt);
	const right = normalizeLogicalClock(b, bUpdatedAt);
	const vectorOrder = compareVersionVectors(left.versions, right.versions);
	if (vectorOrder === 'before') return -1;
	if (vectorOrder === 'after') return 1;
	if (vectorOrder === 'equal') {
		if (left.deviceId === right.deviceId) {
			if (left.wallTime !== right.wallTime) return left.wallTime < right.wallTime ? -1 : 1;
			return 0;
		}
		return left.deviceId < right.deviceId ? -1 : 1;
	}
	if (left.deviceId === right.deviceId) {
		if (left.wallTime !== right.wallTime) return left.wallTime < right.wallTime ? -1 : 1;
		return 0;
	}
	return left.deviceId < right.deviceId ? -1 : 1;
}

export function logicalClockCovers(
	a: ClientStorageLogicalClock | undefined,
	b: ClientStorageLogicalClock | undefined,
	aUpdatedAt: number,
	bUpdatedAt: number,
): boolean {
	const left = normalizeLogicalClock(a, aUpdatedAt);
	const right = normalizeLogicalClock(b, bUpdatedAt);
	const vectorOrder = compareVersionVectors(left.versions, right.versions);
	return vectorOrder === 'after' || vectorOrder === 'equal';
}

export function mergeLogicalClocks(
	a: ClientStorageLogicalClock | undefined,
	b: ClientStorageLogicalClock | undefined,
	aUpdatedAt: number,
	bUpdatedAt: number,
): ClientStorageLogicalClock {
	const left = normalizeLogicalClock(a, aUpdatedAt);
	const right = normalizeLogicalClock(b, bUpdatedAt);
	const versions = cloneVersions(left.versions);
	for (const [deviceId, counter] of Object.entries(right.versions)) {
		versions[deviceId] = Math.max(versions[deviceId] ?? 0, counter);
	}
	const representative = compareLogicalClocks(left, right, aUpdatedAt, bUpdatedAt) >= 0 ? left : right;
	const counter = versions[representative.deviceId] ?? representative.counter;
	return {
		deviceId: representative.deviceId,
		counter,
		wallTime: Math.max(left.wallTime, right.wallTime),
		versions,
	};
}
