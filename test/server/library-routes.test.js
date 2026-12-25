import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiError } from '../../src/server/auth.js';
import { registerLibraryRoutes } from '../../src/server/routes/library-routes.js';
import { createJsonTestApp, withServer } from '../../testing/server/http-test-helpers.js';

function createLibraryRouteTestApp(overrides = {}) {
  return createJsonTestApp((app) => {
    registerLibraryRoutes(app, {
      buildLibraryDiscoveryRunDetail: async ({ runId }) => ({
        checkedAt: '2026-05-01T00:00:00.000Z',
        run: {
          id: runId,
          status: 'completed',
        },
      }),
      buildLibraryDiscoverySummary: async () => ({
        heartbeat: {
          intervalLabel: '15 minutes',
          intervalMs: 900000,
          mode: 'automatic',
          source: 'default',
        },
        lastEvaluatedAt: '2026-04-30T14:00:00.000Z',
        latestRun: null,
        nextEligibleAt: '2026-04-30T18:00:00.000Z',
        requestCounts: {
          blocked: 1,
          cooldown: 2,
          ready: 3,
          totalRequests: 6,
        },
        summary: {
          status: 'ready',
          message: '3 discovery requests are ready to search now.',
        },
      }),
      buildLibraryOrganizePreview: async () => ({
        checkedAt: '2026-05-01T00:10:00.000Z',
        counts: {
          alreadyCanonicalCount: 1,
          blockedAmbiguousCount: 0,
          blockedCount: 0,
          blockedDuplicateTargetCount: 0,
          blockedMissingMetadataCount: 0,
          blockedOutsideRootCount: 0,
          blockedUnmatchedCount: 0,
          blockedUnsupportedExtensionCount: 0,
          matchedFiles: 1,
          renameRequiredCount: 1,
          totalFiles: 2,
        },
        files: [],
        summary: {
          status: 'ready',
          message: '1 library file can be renamed or moved to match the canonical library layout.',
        },
      }),
      buildMediaRequestSummary: async () => ({
        counts: {
          alreadyExists: 1,
          needsFetch: 2,
          needsReview: 1,
          totalRequests: 4,
        },
        recentRequests: [],
        summary: {
          message: '2 requests are waiting for fetch and import follow-up.',
          status: 'active',
        },
      }),
      buildMediaRequestDetail: async ({ mediaRequestId }) => {
        if (mediaRequestId === 'not-found') {
          throw createApiError(404, 'media_request_not_found', 'The specified media request could not be found');
        }
        return {
          events: [{ id: 'evt-1', eventType: 'reassigned', occurredAt: '2026-05-22T12:00:00Z' }],
          hasMoreEvents: false,
          mediaRequest: {
            id: mediaRequestId,
            requestKind: 'release',
            requestState: 'needs_fetch',
            artistName: 'Daft Punk',
            releaseTitle: 'Discovery',
            requestedByUser: { id: 'user-1', role: 'requester', username: 'listener' },
            requestedForUser: { id: 'user-1', role: 'requester', username: 'listener' },
            fulfillmentStatus: { code: 'queued', label: 'Queued', tone: 'info' },
          },
          nextCursor: null,
        };
      },
      buildMediaRequestPipeline: async () => ({
        candidates: [],
      }),
      buildLibraryReconciliationSummary: async () => ({
        fileCounts: {
          ambiguous: 1,
          ignored: 0,
          matched: 2,
          observed: 3,
          unmatched: 0,
        },
        lastReconciledAt: '2026-04-30T12:40:00.000Z',
        releaseCounts: {
          complete: 1,
          duplicate: 0,
          partial: 1,
        },
        summary: {
          status: 'partial',
          message: '1 release is partially satisfied by the current library.',
        },
      }),
      buildLibraryWantedSummary: async () => ({
        lastReconciledAt: '2026-04-30T13:20:00.000Z',
        monitoredArtistCount: 2,
        releaseCounts: {
          missing: 1,
          partial: 1,
          totalWanted: 2,
        },
        summary: {
          status: 'wanted',
          message: '2 monitored releases still need files, including fully missing and partially satisfied releases.',
        },
      }),
      buildLibraryScanRunDetail: async ({ runId }) => ({
        checkedAt: '2026-05-01T00:00:00.000Z',
        run: {
          id: runId,
          status: 'completed',
        },
      }),
      createMediaRequest: async ({ actorUserId, payload }) => ({
        id: 'request-1',
        requestKind: payload.requestKind,
        requestState: 'needs_fetch',
        requestedByUser: {
          id: actorUserId,
          role: 'requester',
          username: 'listener',
        },
        requestedForUser: {
          id: payload.requestedForUserId ?? actorUserId,
          role: 'requester',
          username: 'listener',
        },
      }),
      getRequestMetadata: (request) => ({
        ipAddress: request.headers['x-forwarded-for'] ?? '127.0.0.1',
        userAgent: request.headers['user-agent'] ?? null,
      }),
      limitLibraryDiscoveryRun: (_request, _response, next) => next(),
      limitLibraryScanRun: (_request, _response, next) => next(),
      listMediaRequests: async () => ({
        mediaRequests: [{
          id: 'request-1',
          requestKind: 'release',
          requestState: 'needs_fetch',
          requestedByUser: { id: 'user-1', role: 'requester', username: 'listener' },
          requestedForUser: { id: 'user-1', role: 'requester', username: 'listener' },
        }],
        totalCount: 1,
      }),
      requireCsrf: () => {},
      requireFreshAdminSession: async () => ({ appUserId: 'user-1', csrfToken: 'csrf-token', user: { role: 'admin' } }),
      requireSession: async () => ({ appUserId: 'user-1', csrfToken: 'csrf-token', user: { role: 'requester' } }),
      retryDownloadRecoveryDiscoveryRequest: async () => ({
        accepted: true,
        discoveryRequest: { metadataReleaseId: 'release-1', requestStatus: 'ready' },
        dispatchAlreadyActive: false,
        run: { id: 'discovery-run-1', status: 'pending' },
      }),
      startLibraryDiscoveryRun: async () => ({
        accepted: true,
        run: {
          id: 'discovery-run-1',
          status: 'pending',
        },
      }),
      startLibraryOrganizeApplyRun: async () => ({
        accepted: true,
        run: {
          id: 'organize-run-1',
          status: 'pending',
        },
      }),
      startLibraryScan: async () => ({
        accepted: true,
        run: {
          id: 'run-1',
          status: 'pending',
        },
      }),
      buildLibraryFilterOptions: async () => ({ formats: [], genres: [] }),
      buildLibraryReleases: async () => ({ releases: [], total: 0 }),
      buildLibraryWantedReleases: async () => ({ releases: [], total: 0 }),
      buildReleaseRadar: async () => ({
        checkedAt: '2026-05-07T12:00:00.000Z',
        recent: [],
        upcoming: [],
        windows: { recentDays: 30, upcomingDays: 90 },
      }),
      limitLibraryOrganizeApplyRun: (_request, _response, next) => next(),
      getMediaRequestReassignmentHistory: async () => [
        { id: 'evt-1', eventType: 'reassigned', occurredAt: '2026-05-22T12:00:00Z' },
      ],
      listMediaRequestEventsPage: async () => ({
        events: [{ id: 'evt-2', eventType: 'created', occurredAt: '2026-05-22T11:00:00Z' }],
        hasMore: false,
        nextCursor: null,
      }),
      ...overrides,
    });
  });
}

test('library discovery summary route requires a session and returns the shared discovery payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-19', csrfToken: 'csrf-19' }));
  const buildLibraryDiscoverySummary = t.mock.fn(async () => ({
    heartbeat: {
      intervalLabel: '15 minutes',
      intervalMs: 900000,
      mode: 'automatic',
      source: 'default',
    },
    lastEvaluatedAt: '2026-04-30T14:00:00.000Z',
    latestRun: null,
    nextEligibleAt: '2026-04-30T18:00:00.000Z',
    requestCounts: {
      blocked: 1,
      cooldown: 2,
      ready: 3,
      totalRequests: 6,
    },
    summary: {
      status: 'ready',
      message: '3 discovery requests are ready to search now.',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryDiscoverySummary,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-summary`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(buildLibraryDiscoverySummary.mock.callCount(), 1);
    assert.deepEqual(payload, {
      heartbeat: {
        intervalLabel: '15 minutes',
        intervalMs: 900000,
        mode: 'automatic',
        source: 'default',
      },
      lastEvaluatedAt: '2026-04-30T14:00:00.000Z',
      latestRun: null,
      nextEligibleAt: '2026-04-30T18:00:00.000Z',
      requestCounts: {
        blocked: 1,
        cooldown: 2,
        ready: 3,
        totalRequests: 6,
      },
      summary: {
        status: 'ready',
        message: '3 discovery requests are ready to search now.',
      },
    });
  });
});

test('media request summary route resolves authenticated scope and returns the shared summary payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-50', csrfToken: 'csrf-50', user: { role: 'requester' } }));
  const buildMediaRequestSummary = t.mock.fn(async ({ requestedForUserId }) => ({
    counts: {
      alreadyExists: 1,
      needsFetch: 2,
      needsReview: 0,
      totalRequests: 3,
    },
    recentRequests: [],
    summary: {
      message: `Summary for ${requestedForUserId}`,
      status: 'active',
    },
  }));
  const app = createLibraryRouteTestApp({ buildMediaRequestSummary, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-request-summary`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(buildMediaRequestSummary.mock.calls[0].arguments, [{ requestedForUserId: 'user-50' }]);
    assert.equal(payload.scope, 'mine');
    assert.equal(payload.summary.message, 'Summary for user-50');
  });
});

test('library organize apply route requires admin csrf and starts queued organize execution', async (t) => {
  const requireFreshAdminSession = t.mock.fn(async () => ({ appUserId: 'admin-7', csrfToken: 'csrf-7', user: { role: 'admin' } }));
  const requireCsrf = t.mock.fn();
  const startLibraryOrganizeApplyRun = t.mock.fn(async ({ requestMetadata, triggeredByUserId }) => ({
    accepted: true,
    run: {
      id: 'organize-run-2',
      status: 'pending',
      triggeredByUserId,
      requestMetadata,
    },
  }));
  const app = createLibraryRouteTestApp({
    requireCsrf,
    requireFreshAdminSession,
    startLibraryOrganizeApplyRun,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/organize-runs`, {
      method: 'POST',
      headers: {
        'x-csrf-token': 'csrf-7',
        'x-forwarded-for': '203.0.113.22',
        'user-agent': 'HarmoniarrLibraryTest/1.0',
      },
    });
    const payload = await response.json();

    assert.equal(response.status, 202);
    assert.equal(requireFreshAdminSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.equal(startLibraryOrganizeApplyRun.mock.callCount(), 1);
    assert.deepEqual(startLibraryOrganizeApplyRun.mock.calls[0].arguments[0], {
      requestMetadata: {
        ipAddress: '203.0.113.22',
        userAgent: 'HarmoniarrLibraryTest/1.0',
      },
      triggeredByUserId: 'admin-7',
    });
    assert.equal(payload.ok, true);
    assert.equal(payload.run.id, 'organize-run-2');
  });
});

test('a request that joins another person\'s download does not mention anyone else', async (t) => {
  const createMediaRequest = t.mock.fn(async () => ({ id: 'request-2', linked: true, requestState: 'needs_fetch' }));
  const app = createLibraryRouteTestApp({ createMediaRequest });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests`, {
      body: JSON.stringify({ artistName: 'Radiohead', releaseTitle: 'The Bends' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    const payload = await response.json();

    assert.equal(response.status, 201);
    assert.deepEqual(payload.mediaRequest, { id: 'request-2', linked: true, requestState: 'needs_fetch' });
  });
});

test('media request list route allows admins to read all requests', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-admin', user: { role: 'admin' } }));
  const listMediaRequests = t.mock.fn(async () => ({ mediaRequests: [{ id: 'request-2' }], totalCount: 1 }));
  const app = createLibraryRouteTestApp({ listMediaRequests, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests?scope=all`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(listMediaRequests.mock.calls[0].arguments[0]).sort(), [
      'cursor',
      'limit',
      'offset',
      'requestKind',
      'requestedForUserId',
      'requestState',
      'search',
    ].sort());
    assert.equal(listMediaRequests.mock.calls[0].arguments[0].requestedForUserId, null);
    assert.equal(payload.scope, 'all');
    assert.deepEqual(payload.mediaRequests, [{ id: 'request-2' }]);
  });
});

test('media request list route passes filter params to service', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-admin', user: { role: 'admin' } }));
  const listMediaRequests = t.mock.fn(async () => ({ mediaRequests: [], totalCount: 0 }));
  const app = createLibraryRouteTestApp({ listMediaRequests, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests?scope=all&requestState=needs_fetch&requestKind=track&search=daft`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);

    const args = listMediaRequests.mock.calls[0].arguments[0];
    assert.equal(args.requestState, 'needs_fetch');
    assert.equal(args.requestKind, 'track');
    assert.equal(args.search, 'daft');
    assert.equal(args.requestedForUserId, null);
  });
});

test('media request list route ignores empty filter params', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-admin', user: { role: 'admin' } }));
  const listMediaRequests = t.mock.fn(async () => ({ mediaRequests: [], totalCount: 0 }));
  const app = createLibraryRouteTestApp({ listMediaRequests, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests?scope=all&requestState=&requestKind=&search=`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);

    const args = listMediaRequests.mock.calls[0].arguments[0];
    assert.equal(args.requestState, null);
    assert.equal(args.requestKind, null);
    assert.equal(args.search, null);
  });
});

test('media request list route passes cursor param and returns hasMore/nextCursor', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-admin', user: { role: 'admin' } }));
  const listMediaRequests = t.mock.fn(async () => ({
    mediaRequests: [{ id: 'request-10' }],
    hasMore: true,
    nextCursor: 'eyJjIjoiMjAyNi0wNS0wMVQwMDowMDowMFoiLCJpIjoicmVxLTEwIn0=',
  }));
  const app = createLibraryRouteTestApp({ listMediaRequests, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests?scope=all&cursor=abc123`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);

    const args = listMediaRequests.mock.calls[0].arguments[0];
    assert.equal(args.cursor, 'abc123');
    assert.equal(payload.hasMore, true);
    assert.equal(payload.nextCursor, 'eyJjIjoiMjAyNi0wNS0wMVQwMDowMDowMFoiLCJpIjoicmVxLTEwIn0=');
    assert.equal('totalCount' in payload, false);
  });
});

test('media request list route returns totalCount when no cursor is provided', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-admin', user: { role: 'admin' } }));
  const listMediaRequests = t.mock.fn(async () => ({ mediaRequests: [], totalCount: 42 }));
  const app = createLibraryRouteTestApp({ listMediaRequests, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests?scope=all`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.totalCount, 42);
    assert.equal('hasMore' in payload, false);
    assert.equal('nextCursor' in payload, false);
  });
});

test('media request detail route returns enriched request with events', async (t) => {
  const buildMediaRequestDetail = t.mock.fn(async ({ mediaRequestId }) => ({
    events: [{ id: 'evt-1', eventType: 'reassigned' }],
    hasMoreEvents: false,
    mediaRequest: {
      id: mediaRequestId,
      requestKind: 'release',
      requestState: 'needs_fetch',
      artistName: 'Daft Punk',
      releaseTitle: 'Discovery',
      requestedByUser: { id: 'u-1', role: 'requester', username: 'listener' },
      requestedForUser: { id: 'u-1', role: 'requester', username: 'listener' },
      fulfillmentStatus: { code: 'queued', label: 'Queued', tone: 'info' },
    },
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ buildMediaRequestDetail });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-42`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.mediaRequest.id, 'req-42');
    assert.equal(payload.mediaRequest.artistName, 'Daft Punk');
    assert.equal(payload.mediaRequest.fulfillmentStatus.label, 'Queued');
    assert.equal(payload.events.length, 1);
    assert.equal(payload.hasMoreEvents, false);
    assert.equal(payload.nextCursor, null);
    assert.deepEqual(buildMediaRequestDetail.mock.calls[0].arguments, [{
      actorUserId: 'user-1',
      actorUserRole: 'requester',
      mediaRequestId: 'req-42',
    }]);
  });
});

test('media request pipeline route passes request-read identity and returns candidates', async (t) => {
  const buildMediaRequestPipeline = t.mock.fn(async () => ({
    candidates: [{
      id: 'candidate-1',
      transferProgress: {
        observedAt: '2026-05-31T12:01:02.000Z',
        percentComplete: 42,
        status: 'active',
      },
    }],
  }));
  const app = createLibraryRouteTestApp({ buildMediaRequestPipeline });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-42/pipeline`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.candidates[0].transferProgress.percentComplete, 42);
    assert.deepEqual(buildMediaRequestPipeline.mock.calls[0].arguments, [{
      actorUserId: 'user-1',
      actorUserRole: 'requester',
      mediaRequestId: 'req-42',
    }]);
  });
});

test('media request detail route returns 404 for unknown request', async (t) => {
  const buildMediaRequestDetail = t.mock.fn(async () => {
    throw createApiError(404, 'media_request_not_found', 'The specified media request could not be found');
  });
  const app = createLibraryRouteTestApp({ buildMediaRequestDetail });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/not-found`);
    const payload = await response.json();

    assert.equal(response.status, 404);
    assert.equal(payload.error.code, 'media_request_not_found');
  });
});

test('media request events route returns paginated events with cursor', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async ({ mediaRequestId, cursor, limit }) => ({
    events: [{ id: 'evt-10', eventType: 'created', occurredAt: '2026-05-22T10:00:00Z' }],
    hasMore: true,
    nextCursor: 'next-page-cursor',
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?cursor=abc&limit=25`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.events.length, 1);
    assert.equal(payload.events[0].id, 'evt-10');
    assert.equal(payload.hasMore, true);
    assert.equal(payload.nextCursor, 'next-page-cursor');

    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.mediaRequestId, 'req-1');
    assert.equal(callArgs.cursor, 'abc');
    assert.equal(callArgs.limit, 25);
    assert.equal(callArgs.actorUserId, 'user-1');
    assert.equal(callArgs.actorUserRole, 'requester');
  });
});

test('media request events route defaults limit to 50 when not provided', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events`);
    await response.json();

    assert.equal(response.status, 200);
    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.limit, 50);
    assert.equal(callArgs.cursor, null);
  });
});

test('media request events route caps limit at 100', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?limit=500`);
    await response.json();

    assert.equal(response.status, 200);
    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.limit, 100);
  });
});

test('media request events route treats empty cursor query param as no cursor', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [{ id: 'evt-1', eventType: 'created', occurredAt: '2026-05-22T10:00:00Z' }],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?cursor=`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.cursor, null);
  });
});

test('media request events route returns empty events with hasMore false when cursor matches no results', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?cursor=eyJvIjoiMjAyNi0wNS0yMlQxMjowMDowMFoiLCJpIjoiZXhwaXJlZC1ldnQifQ==`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.events, []);
    assert.equal(payload.hasMore, false);
    assert.equal(payload.nextCursor, null);
  });
});

test('media request events route normalizes non-numeric limit to default', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?limit=abc`);
    await response.json();

    assert.equal(response.status, 200);
    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.limit, 50);
  });
});

test('media request events route normalizes zero limit to default', async (t) => {
  const listMediaRequestEventsPage = t.mock.fn(async () => ({
    events: [],
    hasMore: false,
    nextCursor: null,
  }));
  const app = createLibraryRouteTestApp({ listMediaRequestEventsPage });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/req-1/events?limit=0`);
    await response.json();

    assert.equal(response.status, 200);
    const callArgs = listMediaRequestEventsPage.mock.calls[0].arguments[0];
    assert.equal(callArgs.limit, 50);
  });
});

test('media request events route preserves not-found errors from the event list service', async (t) => {
  const app = createLibraryRouteTestApp({
    listMediaRequestEventsPage: async () => {
      throw createApiError(404, 'media_request_not_found', 'The specified media request could not be found');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/ghost-req/events`);
    const payload = await response.json();

    assert.equal(response.status, 404);
    assert.deepEqual(payload, {
      ok: false,
      error: {
        code: 'media_request_not_found',
        message: 'The specified media request could not be found',
      },
    });
  });
});

test('media request create route passes session ownership and request metadata to the shared service', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-51', csrfToken: 'csrf-51', user: { role: 'requester' } }));
  const requireCsrf = t.mock.fn();
  const createMediaRequest = t.mock.fn(async ({ actorUserId, payload }) => ({
    id: 'request-3',
    requestKind: payload.requestKind,
    requestState: 'needs_fetch',
    requestedByUser: {
      id: actorUserId,
      role: 'requester',
      username: 'listener',
    },
  }));
  const app = createLibraryRouteTestApp({ createMediaRequest, requireCsrf, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-51',
        'x-forwarded-for': '198.51.100.91',
        'user-agent': 'HarmoniarrMediaRequestRouteTest/1.0',
      },
      body: JSON.stringify({
        artistName: 'Daft Punk',
        releaseTitle: 'Discovery',
        requestKind: 'release',
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 201);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.deepEqual(createMediaRequest.mock.calls[0].arguments, [{
      actorUserId: 'user-51',
      actorUserRole: 'requester',
      payload: {
        artistName: 'Daft Punk',
        releaseTitle: 'Discovery',
        requestKind: 'release',
      },
      requestMetadata: {
        ipAddress: '198.51.100.91',
        userAgent: 'HarmoniarrMediaRequestRouteTest/1.0',
      },
    }]);
    assert.equal(payload.ok, true);
    assert.equal(payload.mediaRequest.id, 'request-3');
  });
});

test('media request create route lets admins submit a request for an eligible target user', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-8', csrfToken: 'csrf-8', user: { role: 'admin' } }));
  const requireCsrf = t.mock.fn();
  const createMediaRequest = t.mock.fn(async ({ actorUserId, payload }) => ({
    id: 'request-8',
    requestKind: payload.requestKind,
    requestState: 'needs_fetch',
    requestedByUser: {
      id: actorUserId,
      role: 'admin',
      username: 'owner',
    },
    requestedForUser: {
      id: payload.requestedForUserId,
      role: 'requester',
      username: 'plex-user',
    },
  }));
  const app = createLibraryRouteTestApp({ createMediaRequest, requireCsrf, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-8',
      },
      body: JSON.stringify({
        artistName: 'Boards of Canada',
        releaseTitle: 'Music Has the Right to Children',
        requestKind: 'release',
        requestedForUserId: 'user-plex-8',
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 201);
    assert.deepEqual(createMediaRequest.mock.calls[0].arguments, [{
      actorUserId: 'admin-8',
      actorUserRole: 'admin',
      payload: {
        artistName: 'Boards of Canada',
        releaseTitle: 'Music Has the Right to Children',
        requestKind: 'release',
        requestedForUserId: 'user-plex-8',
      },
      requestMetadata: {
        ipAddress: '127.0.0.1',
        userAgent: 'node',
      },
    }]);
    assert.equal(payload.mediaRequest.requestedForUser.id, 'user-plex-8');
  });
});

test('library discovery run detail route requires a session and returns the exact run payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-20', csrfToken: 'csrf-20' }));
  const buildLibraryDiscoveryRunDetail = t.mock.fn(async ({ runId }) => ({
    checkedAt: '2026-05-01T00:00:00.000Z',
    run: {
      id: runId,
      status: 'failed',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryDiscoveryRunDetail,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-runs/discovery-run-4`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.deepEqual(buildLibraryDiscoveryRunDetail.mock.calls[0].arguments, [{ runId: 'discovery-run-4' }]);
    assert.deepEqual(payload, {
      ok: true,
      libraryDiscoveryRun: {
        checkedAt: '2026-05-01T00:00:00.000Z',
        run: {
          id: 'discovery-run-4',
          status: 'failed',
        },
      },
    });
  });
});

test('library discovery run start route requires a session and returns the accepted run payload', async (t) => {
  const requireFreshAdminSession = t.mock.fn(async () => ({ appUserId: 'user-23', csrfToken: 'csrf-23', user: { role: 'admin' } }));
  const requireCsrf = t.mock.fn();
  const startLibraryDiscoveryRun = t.mock.fn(async ({ requestMetadata, triggeredByUserId }) => ({
    accepted: true,
    run: {
      id: 'discovery-run-4',
      requestMetadata,
      status: 'pending',
      triggeredByUserId,
    },
  }));
  const app = createLibraryRouteTestApp({ requireCsrf, requireFreshAdminSession, startLibraryDiscoveryRun });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-23',
        'x-forwarded-for': '198.51.100.44',
        'user-agent': 'HarmoniarrLibraryDiscoveryRouteTest/1.0',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 202);
    assert.equal(requireFreshAdminSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.deepEqual(startLibraryDiscoveryRun.mock.calls[0].arguments, [{
      requestMetadata: {
        ipAddress: '198.51.100.44',
        userAgent: 'HarmoniarrLibraryDiscoveryRouteTest/1.0',
      },
      triggeredByUserId: 'user-23',
    }]);
    assert.deepEqual(payload, {
      ok: true,
      accepted: true,
      run: {
        id: 'discovery-run-4',
        requestMetadata: {
          ipAddress: '198.51.100.44',
          userAgent: 'HarmoniarrLibraryDiscoveryRouteTest/1.0',
        },
        status: 'pending',
        triggeredByUserId: 'user-23',
      },
    });
  });
});

test('download recovery retry route requires fresh admin csrf and queues discovery', async (t) => {
  const requireFreshAdminSession = t.mock.fn(async () => ({ appUserId: 'admin-7', csrfToken: 'csrf-7', user: { role: 'admin' } }));
  const requireCsrf = t.mock.fn();
  const retryDownloadRecoveryDiscoveryRequest = t.mock.fn(async ({ metadataReleaseId, requestMetadata, triggeredByUserId }) => ({
    accepted: true,
    discoveryRequest: {
      metadataReleaseId,
      requestStatus: 'ready',
    },
    dispatchAlreadyActive: false,
    run: {
      id: 'discovery-run-7',
      requestMetadata,
      triggeredByUserId,
    },
  }));
  const app = createLibraryRouteTestApp({
    requireCsrf,
    requireFreshAdminSession,
    retryDownloadRecoveryDiscoveryRequest,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-requests/release-7/retry-download-recovery`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-7',
        'x-forwarded-for': '203.0.113.77',
        'user-agent': 'HarmoniarrRecoveryRetryRouteTest/1.0',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 202);
    assert.equal(requireFreshAdminSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.deepEqual(retryDownloadRecoveryDiscoveryRequest.mock.calls[0].arguments[0], {
      metadataReleaseId: 'release-7',
      requestMetadata: {
        ipAddress: '203.0.113.77',
        userAgent: 'HarmoniarrRecoveryRetryRouteTest/1.0',
      },
      triggeredByUserId: 'admin-7',
    });
    assert.equal(payload.ok, true);
    assert.equal(payload.accepted, true);
    assert.equal(payload.discoveryRequest.metadataReleaseId, 'release-7');
    assert.equal(payload.run.id, 'discovery-run-7');
  });
});

test('library scan run detail route requires a session and returns the exact run payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-24', csrfToken: 'csrf-24' }));
  const buildLibraryScanRunDetail = t.mock.fn(async ({ runId }) => ({
    checkedAt: '2026-05-01T00:05:00.000Z',
    run: {
      id: runId,
      status: 'completed',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryScanRunDetail,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/scan-runs/scan-run-1`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.deepEqual(buildLibraryScanRunDetail.mock.calls[0].arguments, [{ runId: 'scan-run-1' }]);
    assert.deepEqual(payload, {
      ok: true,
      libraryScanRun: {
        checkedAt: '2026-05-01T00:05:00.000Z',
        run: {
          id: 'scan-run-1',
          status: 'completed',
        },
      },
    });
  });
});

test('library reconciliation summary route requires a session and returns the shared summary payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-17', csrfToken: 'csrf-17' }));
  const buildLibraryReconciliationSummary = t.mock.fn(async () => ({
    fileCounts: {
      ambiguous: 1,
      ignored: 0,
      matched: 8,
      observed: 9,
      unmatched: 0,
    },
    lastReconciledAt: '2026-04-30T12:40:00.000Z',
    releaseCounts: {
      complete: 3,
      duplicate: 0,
      partial: 1,
    },
    summary: {
      status: 'partial',
      message: '1 release is partially satisfied by the current library.',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryReconciliationSummary,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/reconciliation-summary`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(buildLibraryReconciliationSummary.mock.callCount(), 1);
    assert.deepEqual(payload, {
      fileCounts: {
        ambiguous: 1,
        ignored: 0,
        matched: 8,
        observed: 9,
        unmatched: 0,
      },
      lastReconciledAt: '2026-04-30T12:40:00.000Z',
      releaseCounts: {
        complete: 3,
        duplicate: 0,
        partial: 1,
      },
      summary: {
        status: 'partial',
        message: '1 release is partially satisfied by the current library.',
      },
    });
  });
});

test('library organize preview route requires a session and returns the shared planning payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-61', csrfToken: 'csrf-61' }));
  const buildLibraryOrganizePreview = t.mock.fn(async () => ({
    checkedAt: '2026-05-01T00:10:00.000Z',
    counts: {
      alreadyCanonicalCount: 1,
      blockedAmbiguousCount: 0,
      blockedCount: 0,
      blockedDuplicateTargetCount: 0,
      blockedMissingMetadataCount: 0,
      blockedOutsideRootCount: 0,
      blockedUnmatchedCount: 0,
      blockedUnsupportedExtensionCount: 0,
      matchedFiles: 1,
      renameRequiredCount: 1,
      totalFiles: 2,
    },
    files: [],
    summary: {
      status: 'ready',
      message: '1 library file can be renamed or moved to match the canonical library layout.',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryOrganizePreview,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/organize-preview`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(buildLibraryOrganizePreview.mock.callCount(), 1);
    assert.deepEqual(payload, {
      checkedAt: '2026-05-01T00:10:00.000Z',
      counts: {
        alreadyCanonicalCount: 1,
        blockedAmbiguousCount: 0,
        blockedCount: 0,
        blockedDuplicateTargetCount: 0,
        blockedMissingMetadataCount: 0,
        blockedOutsideRootCount: 0,
        blockedUnmatchedCount: 0,
        blockedUnsupportedExtensionCount: 0,
        matchedFiles: 1,
        renameRequiredCount: 1,
        totalFiles: 2,
      },
      files: [],
      summary: {
        status: 'ready',
        message: '1 library file can be renamed or moved to match the canonical library layout.',
      },
    });
  });
});

test('library wanted summary route requires a session and returns the shared wanted payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-21', csrfToken: 'csrf-21' }));
  const buildLibraryWantedSummary = t.mock.fn(async () => ({
    lastReconciledAt: '2026-04-30T13:20:00.000Z',
    monitoredArtistCount: 2,
    releaseCounts: {
      missing: 1,
      partial: 1,
      totalWanted: 2,
    },
    summary: {
      status: 'wanted',
      message: '2 monitored releases still need files, including fully missing and partially satisfied releases.',
    },
  }));
  const app = createLibraryRouteTestApp({
    buildLibraryWantedSummary,
    requireSession,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/wanted-summary`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(buildLibraryWantedSummary.mock.callCount(), 1);
    assert.deepEqual(buildLibraryWantedSummary.mock.calls[0].arguments[0], { appUserId: 'user-21' });
    assert.deepEqual(payload, {
      lastReconciledAt: '2026-04-30T13:20:00.000Z',
      monitoredArtistCount: 2,
      releaseCounts: {
        missing: 1,
        partial: 1,
        totalWanted: 2,
      },
      summary: {
        status: 'wanted',
        message: '2 monitored releases still need files, including fully missing and partially satisfied releases.',
      },
    });
  });
});

test('library scan start route requires a session and returns the accepted run payload', async (t) => {
  const requireFreshAdminSession = t.mock.fn(async () => ({ appUserId: 'user-17', csrfToken: 'csrf-17', user: { role: 'admin' } }));
  const requireCsrf = t.mock.fn();
  const startLibraryScan = t.mock.fn(async ({ requestMetadata, triggeredByUserId }) => ({
    accepted: true,
    run: {
      id: 'run-4',
      requestMetadata,
      status: 'pending',
      triggeredByUserId,
    },
  }));
  const app = createLibraryRouteTestApp({ requireCsrf, requireFreshAdminSession, startLibraryScan });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/scan-runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-17',
        'x-forwarded-for': '198.51.100.88',
        'user-agent': 'HarmoniarrLibraryRouteTest/1.0',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 202);
    assert.equal(requireFreshAdminSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.deepEqual(startLibraryScan.mock.calls[0].arguments, [{
      requestMetadata: {
        ipAddress: '198.51.100.88',
        userAgent: 'HarmoniarrLibraryRouteTest/1.0',
      },
      triggeredByUserId: 'user-17',
    }]);
    assert.deepEqual(payload, {
      ok: true,
      accepted: true,
      run: {
        id: 'run-4',
        requestMetadata: {
          ipAddress: '198.51.100.88',
          userAgent: 'HarmoniarrLibraryRouteTest/1.0',
        },
        status: 'pending',
        triggeredByUserId: 'user-17',
      },
    });
  });
});

test('library discovery run start route preserves forced re-auth failures from the injected admin guard', async () => {
  const app = createLibraryRouteTestApp({
    requireFreshAdminSession: async () => {
      throw createApiError(403, 'reauth_required', 'Re-authentication is required before continuing');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 403);
    assert.deepEqual(payload, {
      ok: false,
      error: {
        code: 'reauth_required',
        message: 'Re-authentication is required before continuing',
      },
    });
  });
});

test('library discovery run start route preserves injected rate limit failures before the shared run service', async (t) => {
  const startLibraryDiscoveryRun = t.mock.fn(async () => ({ accepted: true }));
  const app = createLibraryRouteTestApp({
    limitLibraryDiscoveryRun: (_request, _response, next) => {
      next(createApiError(429, 'rate_limited', 'Too many requests. Try again later.'));
    },
    startLibraryDiscoveryRun,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/discovery-runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 429);
    assert.equal(startLibraryDiscoveryRun.mock.callCount(), 0);
    assert.deepEqual(payload, {
      ok: false,
      error: {
        code: 'rate_limited',
        message: 'Too many requests. Try again later.',
      },
    });
  });
});

test('library scan start route forwards service errors to the api error handler', async () => {
  const app = createLibraryRouteTestApp({
    startLibraryScan: async () => {
      throw createApiError(409, 'library_scan_in_progress', 'A library scan is already running or queued');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/scan-runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-token',
      },
      body: JSON.stringify({}),
    });
    const payload = await response.json();

    assert.equal(response.status, 409);
    assert.deepEqual(payload, {
      ok: false,
      error: {
        code: 'library_scan_in_progress',
        message: 'A library scan is already running or queued',
      },
    });
  });
});

test('library filter-options route requires a session and returns the filter options payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-1', csrfToken: 'csrf-1', user: { role: 'requester' } }));
  const buildLibraryFilterOptions = t.mock.fn(async () => ({ formats: ['FLAC', 'MP3'], genres: ['Rock'] }));

  const app = createLibraryRouteTestApp({ buildLibraryFilterOptions, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/filter-options`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload, { formats: ['FLAC', 'MP3'], genres: ['Rock'] });
    assert.equal(buildLibraryFilterOptions.mock.callCount(), 1);
    assert.equal(requireSession.mock.callCount(), 1);
  });
});

test('library releases route scopes visibility to the signed-in user', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'operator-1', csrfToken: 'csrf-1', user: { role: 'operator' } }));
  const buildLibraryReleases = t.mock.fn(async () => ({ releases: [], total: 0 }));
  const app = createLibraryRouteTestApp({ buildLibraryReleases, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/releases?visibility=removed&status=partial&limit=25`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload, { releases: [], total: 0 });
    assert.deepEqual(buildLibraryReleases.mock.calls[0].arguments[0], {
      appUserId: 'operator-1',
      limit: 25,
      reconciliationStatus: 'partial',
      visibilityState: 'removed',
    });
  });
});

test('library release visibility route requires csrf and forwards operator identity', async (t) => {
  const requireCsrf = t.mock.fn(() => {});
  const requireSession = t.mock.fn(async () => ({ appUserId: 'operator-1', csrfToken: 'csrf-1', user: { role: 'operator' } }));
  const setLibraryReleaseVisibility = t.mock.fn(async () => ({
    target: { metadataReleaseId: 'release-1' },
    visibility: {
      appUserId: 'operator-1',
      metadataReleaseId: 'release-1',
      visibilityState: 'removed',
    },
  }));
  const app = createLibraryRouteTestApp({
    requireCsrf,
    requireSession,
    setLibraryReleaseVisibility,
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/releases/release-1/visibility`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-1',
      },
      body: JSON.stringify({ reason: 'Wrong edition', visibilityState: 'removed' }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.visibility.visibilityState, 'removed');
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.equal(setLibraryReleaseVisibility.mock.callCount(), 1);
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].actorUserId, 'operator-1');
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].actorUserRole, 'operator');
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].metadataReleaseId, 'release-1');
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].reason, 'Wrong edition');
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].visibilityState, 'removed');
    assert.equal(setLibraryReleaseVisibility.mock.calls[0].arguments[0].requestMetadata.ipAddress, '127.0.0.1');
  });
});

test('library filter-options route rejects unauthenticated requests', async (t) => {
  const requireSession = t.mock.fn(async () => {
    throw createApiError(401, 'session_required', 'Authentication required');
  });

  const app = createLibraryRouteTestApp({ requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/filter-options`);

    assert.equal(response.status, 401);
  });
});

test('library wanted-releases route includes discovery details for admin sessions', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-1', user: { role: 'admin' } }));
  const buildLibraryWantedReleases = t.mock.fn(async () => ({
    total: 0,
    wantedReleases: [],
  }));
  const app = createLibraryRouteTestApp({ buildLibraryWantedReleases, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/wanted-releases?status=missing&limit=25`);

    assert.equal(response.status, 200);
    assert.equal(buildLibraryWantedReleases.mock.callCount(), 1);
    assert.deepEqual(buildLibraryWantedReleases.mock.calls[0].arguments[0], {
      appUserId: 'admin-1',
      includeDiscoveryRequestDetails: true,
      limit: 25,
      wantedStatus: 'missing',
    });
  });
});

test('library wanted-releases route omits discovery details for requester sessions', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-1', csrfToken: 'csrf-1', user: { role: 'requester' } }));
  const buildLibraryWantedReleases = t.mock.fn(async () => ({
    total: 0,
    wantedReleases: [],
  }));
  const app = createLibraryRouteTestApp({ buildLibraryWantedReleases, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/wanted-releases`);

    assert.equal(response.status, 200);
    assert.equal(buildLibraryWantedReleases.mock.callCount(), 1);
    assert.equal(buildLibraryWantedReleases.mock.calls[0].arguments[0].appUserId, 'user-1');
    assert.equal(buildLibraryWantedReleases.mock.calls[0].arguments[0].includeDiscoveryRequestDetails, false);
  });
});

test('release radar route requires a session and returns the radar payload', async (t) => {
  const requireSession = t.mock.fn(async () => ({ appUserId: 'user-1', csrfToken: 'csrf-1', user: { role: 'requester' } }));
  const buildReleaseRadar = t.mock.fn(async () => ({
    checkedAt: '2026-05-07T12:00:00.000Z',
    recent: [{ releaseGroupTitle: 'NTS Sessions', artistName: 'Autechre' }],
    upcoming: [],
    windows: { recentDays: 30, upcomingDays: 90 },
  }));

  const app = createLibraryRouteTestApp({ buildReleaseRadar, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/release-radar`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.checkedAt, '2026-05-07T12:00:00.000Z');
    assert.equal(payload.recent.length, 1);
    assert.equal(payload.recent[0].releaseGroupTitle, 'NTS Sessions');
    assert.deepEqual(payload.upcoming, []);
    assert.deepEqual(payload.windows, { recentDays: 30, upcomingDays: 90 });
    assert.equal(requireSession.mock.callCount(), 1);
    assert.equal(buildReleaseRadar.mock.callCount(), 1);
    assert.equal(buildReleaseRadar.mock.calls[0].arguments[0].appUserId, 'user-1');
  });
});

test('release radar route rejects unauthenticated requests', async (t) => {
  const requireSession = t.mock.fn(async () => {
    throw createApiError(401, 'session_required', 'Authentication required');
  });

  const app = createLibraryRouteTestApp({ requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/release-radar`);

    assert.equal(response.status, 401);
  });
});

test('album statuses are looked up for the signed-in person, whatever their role', async (t) => {
  const buildAlbumStatuses = t.mock.fn(async () => ({ 'rg-1': 'requested' }));
  const requireSession = async () => ({ appUserId: 'admin-1', csrfToken: 'csrf-1', user: { role: 'admin' } });

  await withServer(createLibraryRouteTestApp({ buildAlbumStatuses, requireSession }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/album-statuses?releaseGroupIds=rg-1,rg-2&appUserId=someone-else`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, statuses: { 'rg-1': 'requested' } });
    assert.deepEqual(buildAlbumStatuses.mock.calls[0].arguments, [{ appUserId: 'admin-1', releaseGroupIds: ['rg-1', 'rg-2'] }]);
    assert.equal((await fetch(`${baseUrl}/api/v1/library/album-statuses`)).status, 200);
  });
});

test('release radar route forwards recentDays, upcomingDays, and limit query params to buildReleaseRadar', async (t) => {
  const buildReleaseRadar = t.mock.fn(async () => ({
    checkedAt: '2026-05-07T12:00:00.000Z',
    recent: [],
    upcoming: [],
    windows: { recentDays: 7, upcomingDays: 14 },
  }));

  const app = createLibraryRouteTestApp({ buildReleaseRadar });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/release-radar?recentDays=7&upcomingDays=14&limit=20`);

    assert.equal(response.status, 200);
    assert.equal(buildReleaseRadar.mock.callCount(), 1);
    const [callArgs] = buildReleaseRadar.mock.calls;
    assert.equal(callArgs.arguments[0].appUserId, 'user-1');
    assert.equal(callArgs.arguments[0].recentDays, 7);
    assert.equal(callArgs.arguments[0].upcomingDays, 14);
    assert.equal(callArgs.arguments[0].limit, 20);
  });
});

test('media request reassign route requires fresh admin session and csrf', async (t) => {
  const requireFreshAdminSession = t.mock.fn(async () => ({
    appUserId: 'admin-1',
    csrfToken: 'csrf-admin',
    user: { role: 'admin' },
  }));
  const requireCsrf = t.mock.fn();
  const reassignMediaRequest = t.mock.fn(async () => ({
    id: 'request-1',
    requestedForUser: { id: 'user-2', role: 'requester', username: 'new-target' },
  }));
  const app = createLibraryRouteTestApp({ requireCsrf, requireFreshAdminSession, reassignMediaRequest });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/request-1/reassign`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-admin',
        'x-forwarded-for': '10.0.0.5',
        'user-agent': 'ReassignRouteTest/1.0',
      },
      body: JSON.stringify({
        newRequestedForUserId: 'user-2',
        reason: 'Account consolidation',
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requireFreshAdminSession.mock.callCount(), 1);
    assert.equal(requireCsrf.mock.callCount(), 1);
    assert.equal(reassignMediaRequest.mock.callCount(), 1);
    assert.deepEqual(reassignMediaRequest.mock.calls[0].arguments[0], {
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      mediaRequestId: 'request-1',
      newRequestedForUserId: 'user-2',
      reason: 'Account consolidation',
      requestMetadata: {
        ipAddress: '10.0.0.5',
        userAgent: 'ReassignRouteTest/1.0',
      },
    });
    assert.equal(payload.ok, true);
    assert.equal(payload.mediaRequest.requestedForUser.id, 'user-2');
  });
});

test('media request reassignment history route requires admin session', async (t) => {
  const requireSession = t.mock.fn(async () => ({
    appUserId: 'admin-1',
    csrfToken: 'csrf-admin',
    user: { role: 'admin' },
  }));
  const getMediaRequestReassignmentHistory = t.mock.fn(async () => [
    { eventType: 'reassigned', previousRequestedForUserId: 'user-a', newRequestedForUserId: 'user-b', reason: 'transfer', occurredAt: '2026-05-22T12:00:00Z' },
  ]);
  const app = createLibraryRouteTestApp({ getMediaRequestReassignmentHistory, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/request-1/reassignment-history`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.events.length, 1);
    assert.equal(payload.events[0].eventType, 'reassigned');
    assert.equal(getMediaRequestReassignmentHistory.mock.callCount(), 1);
    assert.deepEqual(getMediaRequestReassignmentHistory.mock.calls[0].arguments[0], { mediaRequestId: 'request-1' });
  });
});

test('media request reassignment history route rejects non-admin sessions', async (t) => {
  const requireSession = t.mock.fn(async () => ({
    appUserId: 'user-1',
    csrfToken: 'csrf-1',
    user: { role: 'requester' },
  }));
  const app = createLibraryRouteTestApp({ requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/request-1/reassignment-history`);

    assert.equal(response.status, 403);
  });
});

test('media request cancel route allows request owner to cancel', async (t) => {
  const requireSession = t.mock.fn(async () => ({
    appUserId: 'user-1',
    csrfToken: 'csrf-1',
    user: { role: 'requester' },
  }));
  const requireCsrf = t.mock.fn();
  const cancelMediaRequest = t.mock.fn(async () => ({
    id: 'request-1',
    requestState: 'cancelled',
    requestedByUser: { id: 'user-1', username: 'listener', role: 'requester' },
    requestedForUser: { id: 'user-1', username: 'listener', role: 'requester' },
  }));
  const app = createLibraryRouteTestApp({ cancelMediaRequest, requireCsrf, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/request-1/cancel`, {
      body: JSON.stringify({ reason: 'No longer needed' }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(payload.mediaRequest.requestState, 'cancelled');
    assert.equal(cancelMediaRequest.mock.callCount(), 1);
    assert.equal(cancelMediaRequest.mock.calls[0].arguments[0].mediaRequestId, 'request-1');
    assert.equal(cancelMediaRequest.mock.calls[0].arguments[0].actorUserId, 'user-1');
    assert.equal(cancelMediaRequest.mock.calls[0].arguments[0].reason, 'No longer needed');
  });
});

test('media request cancel route passes actor role through', async (t) => {
  const requireSession = t.mock.fn(async () => ({
    appUserId: 'admin-1',
    csrfToken: 'csrf-admin',
    user: { role: 'admin' },
  }));
  const requireCsrf = t.mock.fn();
  const cancelMediaRequest = t.mock.fn(async () => ({ id: 'request-1', requestState: 'cancelled' }));
  const app = createLibraryRouteTestApp({ cancelMediaRequest, requireCsrf, requireSession });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/library/media-requests/request-1/cancel`, {
      body: JSON.stringify({}),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    assert.equal(response.status, 200);
    assert.equal(cancelMediaRequest.mock.calls[0].arguments[0].actorUserRole, 'admin');
  });
});
