<!--
  Harmoniarr - Soulseek-native music library management
  Copyright (C) 2026 Harmoniarr Contributors

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
  GNU General Public License for more details.

  You should have received a copy of the GNU General Public License
  along with this program. If not, see <https://www.gnu.org/licenses/>.
-->

<script setup>
import { computed, onMounted, useTemplateRef } from 'vue';
import ConfirmRequestModal from '../components/media/ConfirmRequestModal.vue';
import ActivityResourceState from '../components/activity/ActivityResourceState.vue';
import ReleaseCard from '../components/media/ReleaseCard.vue';
import { useAlbumCovers } from '../composables/useAlbumCovers.js';
import { useAlbumRequestDialog } from '../composables/useAlbumRequestDialog.js';
import { useAlbumStatuses } from '../composables/useAlbumStatuses.js';
import { useArtworkGridRoving } from '../composables/useArtworkGridRoving.js';
import { useReleaseRadar } from '../composables/useReleaseRadar.js';
import {
  buildRecentReleasesCardSubtitle,
  buildUpcomingReleasesCardSubtitle,
  getRadarWindowLabel,
} from '../lib/release-radar-normalization.js';

const radar = useReleaseRadar();

// Roving tabindex over the recent + upcoming release grids.
const recentGridEl = useTemplateRef('recentGrid');
useArtworkGridRoving(() => recentGridEl.value, {
  cellSelector: '.hx-media-card__link-area',
  count: () => radar.recent.value.length,
});
const upcomingGridEl = useTemplateRef('upcomingGrid');
useArtworkGridRoving(() => upcomingGridEl.value, {
  cellSelector: '.hx-media-card__link-area',
  count: () => radar.upcoming.value.length,
});

const getReleases = () => [...radar.recent.value, ...radar.upcoming.value];
const { markRequested, statusOf } = useAlbumStatuses({ getReleases });
const { getAlbumCover } = useAlbumCovers({ getAlbums: getReleases, statusOf });
const {
  close: closeRequestDialog,
  confirm: confirmRequest,
  dialogProps: requestDialogProps,
  isRequesting,
  open: openRequestDialog,
  requestedForUserId,
} = useAlbumRequestDialog({
  onRequested: ({ release, requestedForUserId: forUserId }) => {
    if (forUserId === null) markRequested(release);
  },
});

const recentLabel = computed(() =>
  getRadarWindowLabel('recent', radar.windows.value.recentDays),
);

const upcomingLabel = computed(() =>
  getRadarWindowLabel('upcoming', radar.windows.value.upcomingDays),
);
const hasReleaseData = computed(() => radar.recent.value.length > 0 || radar.upcoming.value.length > 0);

onMounted(() => radar.load());
</script>

<template>
  <section class="hx-page">
    <header class="hx-page-header">
      <div>
        <h1 class="hx-page-title">Releases</h1>
        <p class="hx-page-subtitle">New and upcoming releases from monitored artists.</p>
      </div>
      <div class="hx-page-actions">
        <button type="button" class="hx-btn" @click="radar.load()" :disabled="radar.isLoading.value">
          {{ radar.isLoading.value ? 'Loading…' : 'Refresh' }}
        </button>
      </div>
    </header>

    <ActivityResourceState
      v-if="radar.errorMessage.value"
      state="error"
      title="Could not load releases"
      description="Release updates may be temporarily unavailable. Try again to refresh them."
      action-label="Try again"
      :compact="hasReleaseData"
      @action="radar.load()"
    />

    <template v-if="!radar.errorMessage.value || hasReleaseData">
      <!-- Recent releases section -->
      <article class="hx-card">
        <header class="hx-card-header">
          <div>
            <h2 class="hx-card-title">{{ recentLabel }}</h2>
            <p class="hx-card-subtitle">
              {{ buildRecentReleasesCardSubtitle(radar.recent.value.length) }}
            </p>
          </div>
        </header>
        <ActivityResourceState
          v-if="radar.isLoading.value && radar.recent.value.length === 0"
          state="loading"
          :title="`Loading ${recentLabel.toLowerCase()}...`"
        />
        <ActivityResourceState
          v-else-if="radar.recent.value.length === 0 && !radar.isLoading.value"
          state="empty"
          title="No new releases"
          description="No releases from monitored artists have appeared in this window. Monitor more artists or adjust the window."
        />

        <div v-else class="hx-card-body hx-card-body--flush">
          <ul ref="recentGrid" class="hx-artwork-grid" role="list" aria-label="Recent releases">
            <li v-for="(release, index) in radar.recent.value" :key="release.metadataReleaseGroupId ?? index">
              <ReleaseCard
                :release="release"
                :album-status="statusOf(release)"
                :requesting="isRequesting(release)"
                :local-src="getAlbumCover(release)?.url ?? null"
                :dominant-color="getAlbumCover(release)?.dominantColor ?? null"
                :artwork-asset-id="getAlbumCover(release)?.assetId ?? null"
                @request="openRequestDialog"
              />
            </li>
          </ul>
        </div>
      </article>

      <!-- Upcoming releases section -->
      <article class="hx-card">
        <header class="hx-card-header">
          <div>
            <h2 class="hx-card-title">{{ upcomingLabel }}</h2>
            <p class="hx-card-subtitle">
              {{ buildUpcomingReleasesCardSubtitle(radar.upcoming.value.length) }}
            </p>
          </div>
        </header>
        <ActivityResourceState
          v-if="radar.isLoading.value && radar.upcoming.value.length === 0"
          state="loading"
          :title="`Loading ${upcomingLabel.toLowerCase()}...`"
        />
        <ActivityResourceState
          v-else-if="radar.upcoming.value.length === 0 && !radar.isLoading.value"
          state="empty"
          title="No upcoming releases"
          description="No releases from monitored artists are scheduled in this window."
        />

        <div v-else class="hx-card-body hx-card-body--flush">
          <ul ref="upcomingGrid" class="hx-artwork-grid" role="list" aria-label="Upcoming releases">
            <li v-for="(release, index) in radar.upcoming.value" :key="release.metadataReleaseGroupId ?? index">
              <ReleaseCard
                :release="release"
                :album-status="statusOf(release)"
                :requesting="isRequesting(release)"
                :local-src="getAlbumCover(release)?.url ?? null"
                :dominant-color="getAlbumCover(release)?.dominantColor ?? null"
                :artwork-asset-id="getAlbumCover(release)?.assetId ?? null"
                @request="openRequestDialog"
              />
            </li>
          </ul>
        </div>
      </article>
    </template>
  </section>

  <ConfirmRequestModal
    v-model:requested-for-user-id="requestedForUserId"
    v-bind="requestDialogProps"
    :artwork-url="getAlbumCover(requestDialogProps.release)?.url ?? null"
    @confirm="confirmRequest"
    @close="closeRequestDialog"
  />
</template>
