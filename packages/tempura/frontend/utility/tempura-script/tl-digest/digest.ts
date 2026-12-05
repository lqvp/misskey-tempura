/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type {
	RunTlDigestOptions,
	TlDigestError,
	TlDigestPendingCount,
	TlDigestResult,
	TlDigestTimelineParams,
	TlDigestWindow,
} from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';
export {
	createTlDigestController,
	createTlDigestControllerStore,
	PENDING_COUNT_CAP,
	TL_DIGEST_CONTROLLER_KEY,
	TL_DIGEST_CONTROLLER_STORE_KEY,
} from '@tempura/frontend/utility/tempura-script/tl-digest/controller.js';
export type {
	TlDigestController,
	TlDigestControllerStore,
	TlDigestDeps,
} from '@tempura/frontend/utility/tempura-script/tl-digest/controller.js';
export { MAX_SCAN_NOTES } from '@tempura/frontend/utility/tempura-script/tl-digest/timeline.js';
export { claimTlDigestAutoGenerate } from '@tempura/frontend/utility/tempura-script/tl-digest/auto-generate.js';
export type { TlDigestAutoGenerateClaim } from '@tempura/frontend/utility/tempura-script/tl-digest/auto-generate.js';
