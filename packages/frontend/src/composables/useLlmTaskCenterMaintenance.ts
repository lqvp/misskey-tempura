/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onMounted, onUnmounted } from 'vue';
import {
	llmActiveTasks,
	llmHistory,
	loadLlmTaskHistory,
	markStaleDirectLlmTasksInterrupted,
	syncServerLlmJobs,
} from '@/utility/tempura-script/llm/task-center.js';

export function useLlmTaskCenterMaintenance(): void {
	function syncWhenVisible(): void {
		if (window.document.hidden) return;
		void syncServerLlmJobs();
		void markStaleDirectLlmTasksInterrupted();
	}

	let maintenanceInterval: number | undefined;

	onMounted(() => {
		void loadLlmTaskHistory().then(() => syncWhenVisible());
		maintenanceInterval = window.setInterval(() => {
			if (llmHistory.value.some(task => task.mode === 'direct' && task.status === 'running')) {
				void markStaleDirectLlmTasksInterrupted();
			}
			if (llmActiveTasks.value.some(task => task.mode === 'server')) void syncServerLlmJobs();
		}, 15000);
		window.document.addEventListener('visibilitychange', syncWhenVisible);
	});

	onUnmounted(() => {
		if (maintenanceInterval != null) window.clearInterval(maintenanceInterval);
		window.document.removeEventListener('visibilitychange', syncWhenVisible);
	});
}
