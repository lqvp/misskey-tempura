/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { AnonymousAccessFlagKey } from '@/misc/anonymous-access-settings.js';
import { isPrivilegedViewer, viewerContextForLocalUser, type ViewerContext } from '@/misc/viewer-context.js';
import { MetaService } from '@/core/MetaService.js';
import { bindThis } from '@/decorators.js';

@Injectable()
export class AnonymousAccessPolicyService {
	constructor(
		private metaService: MetaService,
	) {
	}

	@bindThis
	public viewerForLocalUser(user: { id: string } | null | undefined): ViewerContext {
		return viewerContextForLocalUser(user);
	}

	/** endpoint 個別の匿名公開フラグで、この viewer がアクセスできるかを返す。 */
	@bindThis
	public async canUseEndpoint(flag: AnonymousAccessFlagKey, viewer: ViewerContext): Promise<boolean> {
		if (isPrivilegedViewer(viewer)) return true;
		// 公開停止はプライバシー制御なので、worker ごとのmeta cacheではなく最新のDB値で判断する。
		return (await this.metaService.fetch(true))[flag];
	}
}
