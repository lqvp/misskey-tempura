/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/_.js';
import type { AnonymousAccessFlagKey } from '@/misc/anonymous-access-settings.js';
import { isPrivilegedViewer, viewerContextForLocalUser, type ViewerContext } from '@/misc/viewer-context.js';
import { bindThis } from '@/decorators.js';

@Injectable()
export class AnonymousAccessPolicyService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,
	) {
	}

	@bindThis
	public viewerForLocalUser(user: { id: string } | null | undefined): ViewerContext {
		return viewerContextForLocalUser(user);
	}

	/** endpoint 個別の匿名公開フラグで、この viewer がアクセスできるかを返す。 */
	@bindThis
	public canUseEndpoint(flag: AnonymousAccessFlagKey, viewer: ViewerContext): boolean {
		if (isPrivilegedViewer(viewer)) return true;
		return this.meta[flag];
	}
}
