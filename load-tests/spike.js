import { posOrderFlow, menuVersionPoll, ownerReportFlow } from './dinner-peak.js';

export { posOrderFlow, menuVersionPoll, ownerReportFlow };

// Spike test: 3x dinner peak (150 orders/min across 50 outlets) for 5 minutes.
export const options = {
  scenarios: {
    pos_orders_spike: {
      executor: 'constant-arrival-rate',
      rate: 150,
      timeUnit: '1m',
      duration: '5m',
      preAllocatedVUs: 80,
      maxVUs: 250,
      exec: 'posOrderFlow',
    },
    menu_version_poll_spike: {
      executor: 'constant-arrival-rate',
      rate: 300,
      timeUnit: '1m',
      duration: '5m',
      preAllocatedVUs: 30,
      maxVUs: 80,
      exec: 'menuVersionPoll',
    },
    owner_reports_spike: {
      executor: 'constant-arrival-rate',
      rate: 6,
      timeUnit: '1m',
      duration: '5m',
      preAllocatedVUs: 4,
      maxVUs: 15,
      exec: 'ownerReportFlow',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    add_item_duration: ['p(95)<500'],
    settle_duration: ['p(95)<500'],
    report_duration: ['p(95)<1500'],
  },
};
