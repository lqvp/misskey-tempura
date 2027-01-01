/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeMonoIconColor } from '@/utility/mono-icon-color.js';

export type MonoIconApplyRequest = {
	color?: string;
	onlyIfUnset: boolean;
};

export function buildMonoIconExitRequest(userSelected: boolean, draftColor: string | null): MonoIconApplyRequest {
	const color = draftColor == null ? null : normalizeMonoIconColor(draftColor);
	if (color == null) {
		return { onlyIfUnset: true };
	}

	return { color, onlyIfUnset: !userSelected };
}
