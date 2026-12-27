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
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ArtistCard from '../components/media/ArtistCard.vue';
import AddArtistModal from '../components/media/AddArtistModal.vue';
import ConfirmRequestModal from '../components/media/ConfirmRequestModal.vue';
import EmptyState from '../components/EmptyState.vue';
import NetworkSearchPanel from '../components/NetworkSearchPanel.vue';
import ReleaseCard from '../components/media/ReleaseCard.vue';
import ReleaseDetailModal from '../components/media/ReleaseDetailModal.vue';
import { useAddArtistModal } from '../composables/useAddArtistModal.js';
import { useAlbumRequestDialog } from '../composables/useAlbumRequestDialog.js';
import { useAlbumStatuses } from '../composables/useAlbumStatuses.js';
import { useArtistMonitoring } from '../composables/useArtistMonitoring.js';
import { useArtworkBatchResolve } from '../composables/useArtworkBatchResolve.js';
import { useArtworkGridRoving } from '../composables/useArtworkGridRoving.js';
import { useSearchMusicWorkflow } from '../composables/useSearchMusicWorkflow.js';
import { buildArtistDetailLocation } from '../lib/artist-detail-route.js';
import { getPreferredReleaseArtwork } from '../lib/release-artwork-resolve.js';
import { getReleaseArtistName, getReleaseYear } from '../lib/release-normalization.js';
import { formatMusicSearchError } from '../lib/search-presentation.js';
import { sessionStore } from '../state/session.js';

const TABS = [
  { key: 'music', label: 'Music' },
  { key: 'soulseek', label: 'Soulseek' },
];

const route = useRoute();
const router = useRouter();

const { getResolved: getResolvedArtwork, resolve: resolveArtworkBatch } = useArtworkBatchResolve();
const {
  hasMissingResults,
  hasMusicResults,
  hasMusicSearched,
  isMusicSearching,
  musicAlbumResults,
  musicArtistResults,
  musicSearchError,
  runMusicSearch,
} = useSearchMusicWorkflow({ resolveArtworkFn: resolveArtworkBatch });

// The address holds the search, so links, reloads and Back all work.
const addressText = computed(() => String([route.query.q].flat()[0] ?? '').trim());
const searchText = ref('');

watch(() => (route.name === 'search' ? addressText.value : null), (text) => {
  // Leaving for another page is not a new search.
  if (text === null) return;
  searchText.value = text;
  void runMusicSearch(text);
}, { immediate: true });

function submitSearch() {
  const text = searchText.value.trim();
  if (!text) return;
  if (text === addressText.value) void runMusicSearch(text);
  else void router.push({ name: 'search', query: { q: text } });
}

function searchAgain() {
  void runMusicSearch(addressText.value);
}

const isAdmin = computed(() => sessionStore.state.user?.role === 'admin');
const activeTab = computed(() => (isAdmin.value && route.query.tab === 'soulseek' ? 'soulseek' : 'music'));
const tabList = useTemplateRef('tabList');

function openTab(key) {
  const { tab: _tab, ...query } = route.query;
  return router.replace({ name: 'search', query: key === 'music' ? query : { ...query, tab: key } });
}

async function moveToTab(key) {
  await openTab(key);
  await nextTick();
  tabList.value?.querySelector('[aria-selected="true"]')?.focus();
}

const monitoring = useArtistMonitoring();
const { isMonitored, isMonitoring } = monitoring;
const {
  addArtistCandidate,
  addArtistErrorMessage,
  addArtistModalOpen,
  addArtistPolicyDefaults,
  closeAddArtistModal,
  openAddArtistModal,
  submitAddArtist,
} = useAddArtistModal({ monitoring });

function getArtistArtwork(artist) {
  return artist?.id ? getResolvedArtwork('musicbrainz_artist', artist.id, 'artist_thumbnail') ?? null : null;
}

function getAlbumArtwork(album) {
  return getPreferredReleaseArtwork(getResolvedArtwork, album);
}

const detailAlbum = ref(null);
const { markRequested, statusOf } = useAlbumStatuses({ getReleases: () => musicAlbumResults.value });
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

function closeDetail() {
  detailAlbum.value = null;
}

function handleDetailRequested({ releaseGroupMbid, requestedForUserId: forUserId }) {
  closeDetail();
  if (forUserId === null) markRequested({ releaseGroupId: releaseGroupMbid });
}

// MusicBrainz adds artists that only share a word with the search. They must not bury the albums.
const FIRST_ARTISTS = 5;
const showsAllArtists = ref(false);
watch(musicArtistResults, () => { showsAllArtists.value = false; });
const visibleArtists = computed(() => (
  showsAllArtists.value ? musicArtistResults.value : musicArtistResults.value.slice(0, FIRST_ARTISTS)
));

// Roving tabindex over each card grid (one tab stop; arrows move focus).
const artistGrid = useTemplateRef('artistGrid');
useArtworkGridRoving(() => artistGrid.value, {
  cellSelector: '.hx-media-card__link-area',
  count: computed(() => visibleArtists.value.length),
});
const albumGrid = useTemplateRef('albumGrid');
useArtworkGridRoving(() => albumGrid.value, {
  cellSelector: '.hx-media-card__link-area',
  count: computed(() => musicAlbumResults.value.length),
});
</script>

<template>
  <section class="hx-page search-view">
    <header class="hx-page-header">
      <h1 class="hx-page-title">Search</h1>
    </header>

    <div v-if="isAdmin" class="hx-tabbar-wrap">
      <div ref="tabList" class="hx-tabbar" role="tablist" aria-label="Where to search">
        <button
          v-for="tab in TABS"
          :id="`search-tab-${tab.key}`"
          :key="tab.key"
          type="button"
          class="hx-tab"
          :class="{ 'is-active': activeTab === tab.key }"
          role="tab"
          :aria-selected="activeTab === tab.key"
          :aria-controls="`search-panel-${tab.key}`"
          :tabindex="activeTab === tab.key ? 0 : -1"
          @click="openTab(tab.key)"
          @keydown.left.prevent="moveToTab(activeTab === 'music' ? 'soulseek' : 'music')"
          @keydown.right.prevent="moveToTab(activeTab === 'music' ? 'soulseek' : 'music')"
          @keydown.home.prevent="moveToTab('music')"
          @keydown.end.prevent="moveToTab('soulseek')"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div
      v-show="activeTab === 'music'"
      id="search-panel-music"
      class="search-panel"
      :role="isAdmin ? 'tabpanel' : undefined"
      :aria-labelledby="isAdmin ? 'search-tab-music' : undefined"
    >
      <form class="search-form" role="search" @submit.prevent="submitSearch">
        <label class="search-form__label" for="music-query">Search for an artist or album</label>
        <div class="search-form__row">
          <input
            id="music-query"
            v-model="searchText"
            class="hx-input search-form__input"
            type="search"
            maxlength="200"
            placeholder="e.g. Radiohead, The Bends"
            autocomplete="off"
          />
          <button type="submit" class="hx-btn" data-variant="primary" :disabled="!searchText.trim()">Search</button>
        </div>
      </form>

      <p v-if="isMusicSearching" class="search-note" role="status">Searching…</p>

      <EmptyState
        v-else-if="musicSearchError"
        :title="formatMusicSearchError(musicSearchError)"
        cta-label="Try again"
        @cta-click="searchAgain"
      />

      <template v-else-if="hasMusicSearched">
        <div v-if="hasMissingResults" class="search-note" role="status">
          <span>Some results could not be loaded.</span>
          <button type="button" class="hx-btn" data-size="sm" @click="searchAgain">Try again</button>
        </div>
        <EmptyState
          v-else-if="!hasMusicResults"
          title="No results found"
          body="Check the spelling, or try just the artist or the album name."
        />

        <section v-if="musicArtistResults.length > 0" class="search-results" aria-labelledby="search-artists-heading">
          <h2 id="search-artists-heading" class="hx-card-title">Artists</h2>
          <ul ref="artistGrid" class="hx-artwork-grid search-grid" role="list" aria-label="Artist search results">
            <li v-for="artist in visibleArtists" :key="artist.id">
              <ArtistCard
                :artist="artist"
                :monitored="isMonitored(artist.id)"
                :monitoring="isMonitoring(artist.id)"
                :to="artist.id ? buildArtistDetailLocation(artist.id, artist.name) : undefined"
                :local-src="getArtistArtwork(artist)?.url ?? null"
                :dominant-color="getArtistArtwork(artist)?.dominantColor ?? null"
                :artwork-asset-id="getArtistArtwork(artist)?.assetId ?? null"
                @monitor="openAddArtistModal"
              />
            </li>
          </ul>
          <button
            v-if="musicArtistResults.length > FIRST_ARTISTS"
            type="button"
            class="hx-btn search-results__more"
            data-size="sm"
            @click="showsAllArtists = !showsAllArtists"
          >
            {{ showsAllArtists ? 'Show fewer artists' : `Show all ${musicArtistResults.length} artists` }}
          </button>
        </section>

        <section v-if="musicAlbumResults.length > 0" class="search-results" aria-labelledby="search-albums-heading">
          <h2 id="search-albums-heading" class="hx-card-title">Albums</h2>
          <ul ref="albumGrid" class="hx-artwork-grid search-grid" role="list" aria-label="Album search results">
            <li v-for="album in musicAlbumResults" :key="album.releaseGroupId">
              <ReleaseCard
                :release="album"
                :album-status="statusOf(album)"
                :requesting="isRequesting(album)"
                :local-src="getAlbumArtwork(album)?.url ?? null"
                :dominant-color="getAlbumArtwork(album)?.dominantColor ?? null"
                :artwork-asset-id="getAlbumArtwork(album)?.assetId ?? null"
                @request="openRequestDialog"
                @detail="detailAlbum = $event"
              />
            </li>
          </ul>
        </section>
      </template>
    </div>

    <div
      v-if="isAdmin"
      v-show="activeTab === 'soulseek'"
      id="search-panel-soulseek"
      role="tabpanel"
      aria-labelledby="search-tab-soulseek"
    >
      <!-- Opened on demand, then kept, so its results survive a change of tab. -->
      <KeepAlive>
        <NetworkSearchPanel v-if="activeTab === 'soulseek'" />
      </KeepAlive>
    </div>

    <ConfirmRequestModal
      v-model:requested-for-user-id="requestedForUserId"
      v-bind="requestDialogProps"
      :artwork-url="getAlbumArtwork(requestDialogProps.release)?.url ?? null"
      @confirm="confirmRequest"
      @close="closeRequestDialog"
    />

    <AddArtistModal
      :open="addArtistModalOpen"
      :artist="addArtistCandidate"
      :artwork="getArtistArtwork(addArtistCandidate)"
      :initial-policy="addArtistPolicyDefaults"
      :saving="addArtistCandidate ? isMonitoring(addArtistCandidate.id) : false"
      :error-message="addArtistErrorMessage"
      @close="closeAddArtistModal"
      @submit="submitAddArtist($event)"
    />

    <ReleaseDetailModal
      v-if="detailAlbum"
      open
      :release-group-mbid="detailAlbum.releaseGroupId"
      :album-status="statusOf(detailAlbum)"
      :artwork-url="getAlbumArtwork(detailAlbum)?.url ?? null"
      :release-title="detailAlbum.title"
      :artist-name="getReleaseArtistName(detailAlbum)"
      :release-year="getReleaseYear(detailAlbum)"
      @close="closeDetail"
      @requested="handleDetailRequested"
    />
  </section>
</template>

<style scoped>
.search-view,
.search-panel {
  display: grid;
  gap: var(--hx-space-5);
  align-content: start;
}

.search-form,
.search-results {
  display: grid;
  gap: var(--hx-space-3);
}

.search-results__more {
  justify-self: start;
}

.search-form__label {
  font-size: var(--hx-text-sm);
  font-weight: 600;
  color: var(--hx-text-strong);
}

.search-form__row {
  display: flex;
  gap: var(--hx-space-2);
}

.search-form__input {
  flex: 1;
  min-width: 0;
}

.search-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--hx-space-3);
  margin: 0;
  color: var(--hx-text-muted);
}

.search-grid {
  --hx-artwork-grid-min: 168px;
}

@media (max-width: 640px) {
  .search-grid {
    --hx-artwork-grid-min: 140px;
  }
}
</style>
