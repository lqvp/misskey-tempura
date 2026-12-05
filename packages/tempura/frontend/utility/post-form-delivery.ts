/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';
import type { DeliveryTargetEditorModelValue } from '@tempura/frontend/components/MkDeliveryTargetEditor.vue';

export type PostFormDeliverySummary = {
	mode: 'include' | 'exclude';
	base: string;
	host: string;
	suffix: string;
};

export function getDeliveryTargetSummary(deliveryTargets: DeliveryTargetEditorModelValue | null): PostFormDeliverySummary | null {
	if (deliveryTargets == null) return null;

	const count = deliveryTargets.hosts.length;
	const base = deliveryTargets.mode === 'include'
		? i18n.tsx._deliveryTargetControl.deliverySummaryInclude({ count })
		: i18n.tsx._deliveryTargetControl.deliverySummaryExclude({ count });
	if (count === 0) return { mode: deliveryTargets.mode, base, host: '', suffix: '' };

	return {
		mode: deliveryTargets.mode,
		base: `${base}（`,
		host: deliveryTargets.hosts[0],
		suffix: count === 1 ? '）' : ` ${i18n.tsx._deliveryTargetControl.andMore({ count: count - 1 })}）`,
	};
}

export function getPostableDeliveryTargets(deliveryTargets: DeliveryTargetEditorModelValue | null): DeliveryTargetEditorModelValue | undefined {
	return deliveryTargets != null && !(deliveryTargets.mode === 'exclude' && deliveryTargets.hosts.length === 0) ? deliveryTargets : undefined;
}
