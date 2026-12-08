/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';

export function llmPurposeLabel(purpose: string): string {
	switch (purpose) {
		case 'note-summary': return i18n.ts._llm.summarizeNote;
		case 'profile-summary': return i18n.ts._llm.summarizeProfile;
		case 'post-review': return i18n.ts._llm.postReview;
		case 'notification-digest': return i18n.ts._llm.notificationDigest;
		default: return purpose;
	}
}

export function llmTaskStatusLabel(status: string): string {
	switch (status) {
		case 'queued': return i18n.ts._llm.statusQueued;
		case 'running': return i18n.ts._llm.statusRunning;
		case 'succeeded': return i18n.ts._llm.statusSucceeded;
		case 'failed': return i18n.ts._llm.statusFailed;
		case 'canceled': return i18n.ts._llm.statusCanceled;
		case 'expired': return i18n.ts._llm.statusExpired;
		case 'interrupted': return i18n.ts._llm.statusInterrupted;
		default: return status;
	}
}
