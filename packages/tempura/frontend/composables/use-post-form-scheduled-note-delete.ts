/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref } from 'vue';
import { prefer } from '@/preferences.js';
import type { DeleteScheduleEditorModelValue } from '@tempura/frontend/components/MkDeleteScheduleEditor.vue';

export function createDefaultScheduledNoteDelete(): DeleteScheduleEditorModelValue {
	return {
		deleteAt: null,
		deleteAfter: prefer.s.defaultScheduledNoteDeleteTime,
		isValid: true,
		isScheduledForPrivate: false,
	};
}

export function usePostFormScheduledNoteDelete() {
	const scheduledNoteDelete = ref<DeleteScheduleEditorModelValue | null>(prefer.s.defaultScheduledNoteDelete ? createDefaultScheduledNoteDelete() : null);
	const isScheduledNoteDeleteValid = computed(() => scheduledNoteDelete.value == null || scheduledNoteDelete.value.isValid);

	function toggleScheduledNoteDelete() {
		if (scheduledNoteDelete.value) {
			scheduledNoteDelete.value = null;
		} else {
			scheduledNoteDelete.value = createDefaultScheduledNoteDelete();
		}
	}

	return {
		scheduledNoteDelete,
		isScheduledNoteDeleteValid,
		toggleScheduledNoteDelete,
	};
}
