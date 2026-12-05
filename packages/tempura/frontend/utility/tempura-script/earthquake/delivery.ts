/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { speakAlert } from '@tempura/frontend/utility/tempura-script/earthquake/tts.js';

type DeliveryOptions = {
	toastPrefix?: string;
	ttsPrefix?: string;
};

/** 地震・津波系通知の toast/TTS 配送を1箇所に揃える。 */
export function deliverEarthquakeNotification(
	message: string,
	options: DeliveryOptions = {},
): void {
	toast(`${options.toastPrefix ?? ''}${message}`, { duration: prefer.s.earthquakeWarningToastDuration || 10000 });

	if (prefer.s.enableEarthquakeWarningTts) {
		speakAlert(`${options.ttsPrefix ?? options.toastPrefix ?? ''}${message}`);
	}
}
