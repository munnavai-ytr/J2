import { ALL_CONFIGURED_MODELS, normalizeGeminiModelId } from './models';
import { STRINGS } from './strings';
import type { KeyTestStatus, ModelAvailabilityMap } from './types';

const GEMINI_MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_PAGINATION_PAGES = 20;

interface GeminiModelEntry {
  name?: string;
}

interface GeminiModelsListResponse {
  models?: GeminiModelEntry[];
  nextPageToken?: string;
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

export interface KeyTestEvaluation {
  status: KeyTestStatus;
  availability: ModelAvailabilityMap | null;
  availableModelIds: string[];
}

export async function testGeminiApiKey(
  rawApiKey: string
): Promise<KeyTestEvaluation> {
  const apiKey = rawApiKey.trim();
  if (!apiKey) {
    return {
      status: { state: 'invalid', message: STRINGS.settings.keyEmptyError },
      availability: null,
      availableModelIds: [],
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: { state: 'offline', message: STRINGS.settings.keyTestOffline },
      availability: null,
      availableModelIds: [],
    };
  }

  const foundIds = new Set<string>();
  let pageToken: string | undefined;
  let pagesFetched = 0;

  try {
    do {
      const requestUrl = pageToken
        ? `${GEMINI_MODELS_ENDPOINT}?pageToken=${encodeURIComponent(pageToken)}`
        : GEMINI_MODELS_ENDPOINT;

      const response = await fetch(requestUrl, {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey,
        },
        cache: 'no-store',
      });

      let payload: GeminiModelsListResponse | null = null;
      try {
        payload = (await response.json()) as GeminiModelsListResponse;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        if (response.status === 429 || payload?.error?.status === 'RESOURCE_EXHAUSTED') {
          return {
            status: {
              state: 'rate_limit',
              message: STRINGS.settings.keyTestRateLimit,
            },
            availability: null,
            availableModelIds: [],
          };
        }

        if (
          response.status === 400 ||
          response.status === 401 ||
          response.status === 403 ||
          payload?.error?.status === 'PERMISSION_DENIED' ||
          payload?.error?.status === 'UNAUTHENTICATED'
        ) {
          return {
            status: {
              state: 'invalid',
              message: STRINGS.settings.keyTestInvalid,
            },
            availability: null,
            availableModelIds: [],
          };
        }

        return {
          status: {
            state: 'error',
            message: STRINGS.settings.keyTestUnknownError,
          },
          availability: null,
          availableModelIds: [],
        };
      }

      const models = Array.isArray(payload?.models) ? payload.models : [];
      for (const entry of models) {
        if (typeof entry?.name === 'string' && entry.name.trim().length > 0) {
          foundIds.add(normalizeGeminiModelId(entry.name));
        }
      }

      pageToken =
        typeof payload?.nextPageToken === 'string' &&
        payload.nextPageToken.length > 0
          ? payload.nextPageToken
          : undefined;
      pagesFetched += 1;
    } while (pageToken && pagesFetched < MAX_PAGINATION_PAGES);

    const availability: ModelAvailabilityMap = {};
    for (const model of ALL_CONFIGURED_MODELS) {
      availability[model.id] = foundIds.has(model.id);
    }

    return {
      status: {
        state: 'valid',
        modelCount: foundIds.size,
        testedAt: Date.now(),
      },
      availability,
      availableModelIds: Array.from(foundIds),
    };
  } catch {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    return {
      status: {
        state: isOffline ? 'offline' : 'error',
        message: isOffline
          ? STRINGS.settings.keyTestOffline
          : STRINGS.settings.keyTestUnknownError,
      },
      availability: null,
      availableModelIds: [],
    };
  }
}
