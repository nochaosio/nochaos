// Default cluster of the Kubernetes scenarios (the same as qa/features/infra/kubernetes).
export const CLUSTER = {
  nodes: [['node-a', true, 0.5], ['node-b', false, 1.5]],
  pods: [['shop', 'api-7d9f-abcde', 'node-a', 2, 0.25, 3], ['shop', 'api-7d9f-fghij', 'node-a', 2, 0.15, 0], ['jobs', 'migrate-xyz', 'node-b', 4, 0, 0]],
  deps: [['shop', 'api', 3, 2], ['shop', 'web', 2, 2]],
};
