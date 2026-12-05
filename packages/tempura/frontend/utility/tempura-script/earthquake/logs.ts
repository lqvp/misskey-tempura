/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import type { ConnectionLogEntry, DataLogEntry } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

const MAX_LOG_ENTRIES = 100;

let connectionLog: ConnectionLogEntry[] = [];
let dataLog: DataLogEntry[] = [];

function logLevel(): string {
	return prefer.s.earthquakeWarningLogLevel || 'none';
}

function prependCapped<T>(entries: T[], entry: T): T[] {
	entries.unshift(entry);
	return entries.length > MAX_LOG_ENTRIES ? entries.slice(0, MAX_LOG_ENTRIES) : entries;
}

export function addToConnectionLog(type: ConnectionLogEntry['type'], timestamp: Date, message: string): void {
	const level = logLevel();
	if (level === 'none') return;
	if (level === 'basic' && type !== 'error') return;

	console.debug(`[EarthquakeWarning] [${type}] ${message}`);
	connectionLog = prependCapped(connectionLog, { type, timestamp, message });
}

export function addToDataLog(type: DataLogEntry['type'], timestamp: Date, data: unknown): void {
	if (logLevel() !== 'detailed') return;

	console.debug(`[EarthquakeWarning] [Data ${type}]`, data);
	dataLog = prependCapped(dataLog, { type, timestamp, data });
}

export function initializeLogs(): void {
	connectionLog = [];
	dataLog = [];
	addToConnectionLog('info', new Date(), 'Earthquake warning system initialized');
}

export function getConnectionLogs(): ConnectionLogEntry[] {
	return [...connectionLog];
}

export function getDataLogs(): DataLogEntry[] {
	return [...dataLog];
}

export function clearAllLogs(): void {
	connectionLog = [];
	dataLog = [];
	addToConnectionLog('info', new Date(), 'Logs cleared');
}
