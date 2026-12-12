import {
  posOrderFlow,
  kdsWebSocketFlow,
  menuVersionPoll,
  ownerReportFlow,
  menuEditFlow,
} from './dinner-peak.js';

export {
  posOrderFlow,
  kdsWebSocketFlow,
  menuVersionPoll,
  ownerReportFlow,
  menuEditFlow,
};

// Soak test: sustained dinner peak (50 orders/min) for 2 hours to detect memory leaks and pool exhaustion.
export const options = {
  scenarios: {
    pos_orders_soak: {
      executor: 'constant-arrival-rate',
      rate: 50,
      timeUnit: '1m',
      duration: '120m',
      preAllocatedVUs: 30,
      maxVUs: 120,
      exec: 'posOrderFlow',
    },
    kds_websocket_soak: {
      executor: 'per-vu-iterations',
      vus: 50,
      iterations: 1,
      maxDuration: '122m',
      exec: 'kdsWebSocketFlow',
    },
    menu_version_poll_soak: {
      executor: 'constant-arrival-rate',
      rate: 100,
      timeUnit: '1m',
      duration: '120m',
      preAllocatedVUs: 10,
      maxVUs: 40,
      exec: 'menuVersionPoll',
    },
    owner_reports_soak: {
      executor: 'constant-arrival-rate',
      rate: 2,
      timeUnit: '1m',
      duration: '120m',
      preAllocatedVUs: 2,
      maxVUs: 10,
      exec: 'ownerReportFlow',
    },
    menu_edits_soak: {
      executor: 'constant-arrival-rate',
      rate: 1,
      timeUnit: '5m',
      duration: '120m',
      preAllocatedVUs: 1,
      maxVUs: 3,
      exec: 'menuEditFlow',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    add_item_duration: ['p(95)<300'],
    settle_duration: ['p(95)<300'],
    report_duration: ['p(95)<1000'],
  },
};
