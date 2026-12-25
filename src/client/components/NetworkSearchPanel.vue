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
import { computed, onBeforeUnmount, onMounted } from 'vue';
import EmptyState from './EmptyState.vue';
import { useNetworkSearchWorkflow } from '../composables/useNetworkSearchWorkflow.js';
import {
  buildNetworkNoResultsBody,
  buildNetworkSearchStateLabel,
  buildNetworkStatusLabel,
  buildNetworkStatusTone,
  formatBytes,
  formatFileCountLabel,
  formatNetworkSearchError,
  formatPeerCountLabel,
  formatSpeed,
  totalSizeForResponse,
} from '../lib/search-presentation.js';

/** Searches Soulseek itself, for admins: who has matching files, and how fast they are. */
const {
  attachVisibilityListener,
  destroy,
  hasNetworkSearched,
  isNetworkSearching,
  isProbingStatus,
  minimumFileCount,
  networkErrorMessage,
  networkQuery,
  refreshStatus,
  responseLimit,
  runNetworkSearch,
  searchMeta,
  slskdStatus,
  sortedResponses,
  totalFiles,
  totalResultBytes,
} = useNetworkSearchWorkflow();
void refreshStatus();

const statusTone = computed(() => buildNetworkStatusTone(slskdStatus.value));
const statusLabel = computed(() => buildNetworkStatusLabel(slskdStatus.value, isProbingStatus.value));
const networkStateLabel = computed(() => buildNetworkSearchStateLabel(searchMeta.value?.state ?? ''));
const topPeer = computed(() => sortedResponses.value[0] ?? null);
const networkPeerCount = computed(() => sortedResponses.value.length);

const networkSummaryCards = computed(() => ([
  {
    body: hasNetworkSearched.value
      ? 'Filtered by the current minimum file threshold.'
      : 'Peers appear after the first search dispatch.',
    label: 'Peers',
    value: formatPeerCountLabel(networkPeerCount.value),
  },
  {
    body: hasNetworkSearched.value
      ? 'Includes every file returned before client-side display filtering.'
      : 'File totals are aggregated across all responders.',
    label: 'Files',
    value: formatFileCountLabel(totalFiles.value),
  },
  {
    body: hasNetworkSearched.value
      ? 'Combined size estimate for the returned result set.'
      : 'Result volume is estimated as responses arrive.',
    label: 'Payload',
    value: formatBytes(totalResultBytes.value),
  },
]));

onMounted(() => attachVisibilityListener());
onBeforeUnmount(() => destroy());
</script>

<template>
  <div class="network-search">
    <article class="hx-card">
      <div class="hx-card-body network-search__form">
        <div class="network-search__signals">
          <span class="hx-pill" :data-tone="statusTone">{{ statusLabel }}</span>
          <span v-if="isNetworkSearching" class="hx-pill" data-tone="warning">Polling live responses</span>
          <span v-else-if="networkStateLabel" class="hx-pill" data-tone="success">{{ networkStateLabel }}</span>
        </div>

        <form
          class="search-network-grid"
          role="search"
          @submit.prevent="runNetworkSearch"
        >
          <div class="search-network-field search-network-field--query">
            <label class="hx-field-label" for="network-query">Query</label>
            <input
              id="network-query"
              v-model="networkQuery"
              class="hx-input"
              type="search"
              placeholder="artist - album, song title, or filename fragment"
              :disabled="isNetworkSearching"
            />
          </div>
          <div class="search-network-field">
            <label class="hx-field-label" for="network-limit">Response limit</label>
            <input
              id="network-limit"
              v-model.number="responseLimit"
              class="hx-input"
              type="number"
              min="1"
              max="500"
              :disabled="isNetworkSearching"
            />
          </div>
          <div class="search-network-field">
            <label class="hx-field-label" for="network-min-files">Min files</label>
            <input
              id="network-min-files"
              v-model.number="minimumFileCount"
              class="hx-input"
              type="number"
              min="1"
              :disabled="isNetworkSearching"
            />
          </div>
          <div class="search-network-field search-network-field--actions">
            <button
              type="submit"
              class="hx-btn"
              data-variant="primary"
              :disabled="isNetworkSearching || !networkQuery.trim()"
            >
              {{ isNetworkSearching ? 'Searching...' : 'Search' }}
            </button>
            <button
              type="button"
              class="hx-btn"
              :disabled="isProbingStatus"
              @click="refreshStatus"
            >
              Refresh status
            </button>
          </div>
        </form>
      </div>
    </article>

    <section class="search-summary-grid" aria-label="Network search summary">
      <article v-for="card in networkSummaryCards" :key="card.label" class="hx-card search-summary-card">
        <div class="hx-card-body">
          <span class="search-summary-card__label">{{ card.label }}</span>
          <strong class="search-summary-card__value">{{ card.value }}</strong>
          <p class="search-summary-card__body">{{ card.body }}</p>
        </div>
      </article>
    </section>

    <article v-if="topPeer" class="hx-card search-peer-highlight">
      <div class="hx-card-body">
        <div class="search-peer-highlight__header">
          <div>
            <span class="search-summary-card__label">Top responder</span>
            <h2 class="search-peer-highlight__identity">{{ topPeer.username }}</h2>
          </div>
          <span class="hx-pill" :data-tone="topPeer.hasFreeUploadSlot ? 'success' : 'warning'">
            {{ topPeer.hasFreeUploadSlot ? 'Free slot' : 'Queued' }}
          </span>
        </div>
        <div class="search-peer-highlight__stats">
          <span>{{ formatFileCountLabel(topPeer.fileCount ?? topPeer.files?.length ?? 0) }}</span>
          <span>{{ formatBytes(totalSizeForResponse(topPeer)) }}</span>
          <span>{{ formatSpeed(topPeer.uploadSpeed) }}</span>
        </div>
      </div>
    </article>

    <article v-if="networkErrorMessage" class="hx-card">
      <div class="hx-card-body">
        <span class="hx-pill" data-tone="danger">{{ formatNetworkSearchError(networkErrorMessage) }}</span>
      </div>
    </article>

    <article class="hx-card search-results-card">
      <header class="hx-card-header search-results-card__header">
        <div>
          <h2 class="hx-card-title">Results</h2>
          <p class="hx-card-subtitle">
            {{ formatPeerCountLabel(networkPeerCount) }}
            · {{ formatFileCountLabel(totalFiles) }}
            <span v-if="networkStateLabel"> · {{ networkStateLabel }}</span>
          </p>
        </div>
        <div v-if="isNetworkSearching" class="hx-card-actions">
          <span class="hx-pill" data-tone="warning">Polling...</span>
        </div>
      </header>

      <div v-if="!hasNetworkSearched && !isNetworkSearching" class="hx-card-body">
        <EmptyState
          title="Start a network search"
          :body="buildNetworkNoResultsBody()"
        >
          <template #icon>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 8.5A14.6 14.6 0 0 1 12 6c3 0 5.7.9 8 2.5" />
              <path d="M6.5 12A10.6 10.6 0 0 1 12 10c2.2 0 4.1.6 5.5 2" />
              <path d="M9.5 15.5A6.4 6.4 0 0 1 12 15c1 0 1.8.2 2.5.5" />
              <circle cx="12" cy="19" r="1.5" />
            </svg>
          </template>
        </EmptyState>
      </div>

      <div v-else-if="!sortedResponses.length && !isNetworkSearching" class="hx-card-body">
        <div class="hx-empty search-empty-results">
          <p class="hx-empty-title">No results yet</p>
          <p class="hx-empty-copy">{{ buildNetworkNoResultsBody() }}</p>
        </div>
      </div>

      <div v-else class="hx-card-body is-flush">
        <div class="hx-table-scroll">
          <table class="hx-table">
            <thead>
              <tr>
                <th>User</th>
                <th class="hx-table-num">Files</th>
                <th class="hx-table-num">Total size</th>
                <th class="hx-table-num">Upload speed</th>
                <th class="hx-table-num">Queue</th>
                <th>Slot</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="response in sortedResponses" :key="response.username">
                <td>{{ response.username }}</td>
                <td class="hx-table-num">{{ response.fileCount ?? response.files?.length ?? 0 }}</td>
                <td class="hx-table-num">{{ formatBytes(totalSizeForResponse(response)) }}</td>
                <td class="hx-table-num">{{ formatSpeed(response.uploadSpeed) }}</td>
                <td class="hx-table-num">{{ response.queueLength ?? 0 }}</td>
                <td>
                  <span class="hx-pill" :data-tone="response.hasFreeUploadSlot ? 'success' : 'warning'">
                    {{ response.hasFreeUploadSlot ? 'Free' : 'Busy' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.network-search {
  display: grid;
  gap: var(--hx-space-5);
  align-content: start;
}

.network-search__form {
  display: grid;
  gap: var(--hx-space-4);
}

.network-search__signals {
  display: flex;
  flex-wrap: wrap;
  gap: var(--hx-space-2);
}

.search-network-grid {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) repeat(2, minmax(132px, 0.8fr)) auto;
  gap: var(--hx-space-3);
  align-items: end;
}

.search-network-field {
  display: grid;
  gap: var(--hx-space-2);
}

.search-network-field--actions {
  display: flex;
  gap: var(--hx-space-2);
  align-items: center;
  justify-content: flex-end;
}

.search-summary-grid {
  display: grid;
  gap: var(--hx-space-3);
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.search-summary-card__label {
  display: inline-block;
  margin-bottom: var(--hx-space-2);
  font-size: var(--hx-text-xs);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--hx-text-muted);
}

.search-summary-card__value {
  display: block;
  font-size: clamp(1.35rem, 1.5vw, 1.7rem);
  line-height: 1.05;
  color: var(--hx-text-strong);
}

.search-summary-card__body {
  margin: var(--hx-space-2) 0 0;
  font-size: var(--hx-text-sm);
  line-height: 1.55;
  color: var(--hx-text-muted);
}

.search-results-card__header {
  align-items: flex-start;
}

.search-peer-highlight__header {
  display: flex;
  justify-content: space-between;
  gap: var(--hx-space-3);
  align-items: flex-start;
  flex-wrap: wrap;
}

.search-peer-highlight__identity {
  margin: var(--hx-space-2) 0 0;
  font-size: var(--hx-text-xl);
  line-height: 1.05;
  color: var(--hx-text-strong);
}

.search-peer-highlight__stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--hx-space-3);
  margin-top: var(--hx-space-3);
  color: var(--hx-text-muted);
  font-size: var(--hx-text-sm);
}

.search-empty-results {
  padding-block: var(--hx-space-4);
}

@media (max-width: 960px) {
  .search-network-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .search-network-field--query {
    grid-column: 1 / -1;
  }

  .search-network-field--actions {
    grid-column: 1 / -1;
    justify-content: flex-start;
  }

  .search-summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .search-summary-grid,
  .search-network-grid {
    grid-template-columns: 1fr;
  }

  .search-network-field--actions {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
