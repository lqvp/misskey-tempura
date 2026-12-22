<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-bell"></i></template>
	<template #label>{{ i18n.ts.persistNotificationsToDb }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>
	<template v-if="form.savedState.persistNotificationsToDb" #suffix>{{ i18n.ts.enabled }}</template>
	<template v-else #suffix>{{ i18n.ts.disabled }}</template>
	<template v-if="form.modified.value" #footer>
		<MkFormFooter :form="form"/>
	</template>

	<div class="_gaps_m">
		<MkSwitch v-model="form.state.persistNotificationsToDb" :disabled="meta.notificationsPersistToDbOverriddenByConfig">
			<template #label>{{ i18n.ts.persistNotificationsToDb }}<span v-if="form.modifiedStates.persistNotificationsToDb" class="_modified">{{ i18n.ts.modified }}</span></template>
			<template #caption>
				<div>{{ i18n.ts.persistNotificationsToDbDescription }}</div>
				<div v-if="meta.notificationsPersistToDbOverriddenByConfig">{{ i18n.ts.overriddenByConfigFile }}</div>
			</template>
		</MkSwitch>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { useForm } from '@/composables/use-form.js';
import * as Misskey from 'misskey-js';
import MkSwitch from '@/components/MkSwitch.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkFormFooter from '@/components/MkFormFooter.vue';
import * as os from '@/os.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const form = useForm({
	persistNotificationsToDb: props.meta.persistNotificationsToDb,
}, async (state) => {
	await os.apiWithDialog('admin/update-meta', {
		persistNotificationsToDb: state.persistNotificationsToDb,
	});
	fetchInstance(true);
});
</script>
