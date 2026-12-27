import type { WeightedEndpoint } from '../config/schema.js';

/**
 * Deterministic smooth weighted round-robin selector (Nginx-style) so endpoint traffic
 * matches configured weights exactly without burstiness.
 */
export class WeightedEndpointSelector {
  private readonly items: Array<{ endpoint: WeightedEndpoint; currentWeight: number }>;
  private readonly totalWeight: number;

  constructor(endpoints: readonly WeightedEndpoint[]) {
    if (endpoints.length === 0) {
      throw new Error('WeightedEndpointSelector requires at least one endpoint.');
    }
    this.items = endpoints.map((endpoint) => ({ endpoint, currentWeight: 0 }));
    this.totalWeight = endpoints.reduce((sum, ep) => sum + ep.weight, 0);
  }

  next(): WeightedEndpoint {
    if (this.items.length === 1) {
      return this.items[0]!.endpoint;
    }

    let best = this.items[0]!;
    for (const item of this.items) {
      item.currentWeight += item.endpoint.weight;
      if (item.currentWeight > best.currentWeight) {
        best = item;
      }
    }
    best.currentWeight -= this.totalWeight;
    return best.endpoint;
  }
}
