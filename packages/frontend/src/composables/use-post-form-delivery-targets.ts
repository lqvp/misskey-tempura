/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, defineAsyncComponent, ref } from 'vue';
import * as os from '@/os.js';
import { getDeliveryTargetSummary, getPostableDeliveryTargets } from '@/utility/post-form-delivery.js';
import type { DeliveryTargetEditorModelValue } from '@/components/MkDeliveryTargetEditor.vue';

export function usePostFormDeliveryTargets() {
	const deliveryTargets = ref<DeliveryTargetEditorModelValue | null>(null);
	let dialogDispose: (() => void) | null = null;

	function openDeliveryTargetsDialog() {
		const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkDeliveryTargetEditorDialog.vue')), {
			modelValue: deliveryTargets.value ?? {
				mode: 'include',
				hosts: [],
			},
		}, {
			'update:modelValue': value => {
				deliveryTargets.value = value;
			},
			destroyed: () => {
				deliveryTargets.value = null;
			},
			closed: () => {
				dispose();
				if (dialogDispose === dispose) dialogDispose = null;
			},
		});
		dialogDispose = dispose;
	}

	function disposeDeliveryTargetsDialog() {
		dialogDispose?.();
	}

	const deliverySummary = computed(() => getDeliveryTargetSummary(deliveryTargets.value));
	const postableDeliveryTargets = computed(() => getPostableDeliveryTargets(deliveryTargets.value));

	return {
		deliveryTargets,
		deliverySummary,
		postableDeliveryTargets,
		openDeliveryTargetsDialog,
		disposeDeliveryTargetsDialog,
	};
}
