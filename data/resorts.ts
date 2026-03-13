export type Resort = {
  name: string;
  lat: number;
  lon: number;
  snowLat: number;
  snowLon: number;
  canyonRoute: "SR210" | "SR190";
  baselineFreeFlowMinutes: number;
};

export const resorts: Resort[] = [
  {
    name: "Alta",
    lat: 40.5886,
    lon: -111.637,
    snowLat: 40.5886,
    snowLon: -111.637,
    canyonRoute: "SR210",
    baselineFreeFlowMinutes: 40,
  },
  {
    name: "Snowbird",
    lat: 40.5808,
    lon: -111.6555,
    snowLat: 40.5808,
    snowLon: -111.6555,
    canyonRoute: "SR210",
    baselineFreeFlowMinutes: 42,
  },
  {
    name: "Brighton",
    lat: 40.5989,
    lon: -111.5832,
    snowLat: 40.5989,
    snowLon: -111.5832,
    canyonRoute: "SR190",
    baselineFreeFlowMinutes: 36,
  },
  {
    name: "Solitude",
    lat: 40.6197,
    lon: -111.591,
    snowLat: 40.6197,
    snowLon: -111.591,
    canyonRoute: "SR190",
    baselineFreeFlowMinutes: 34,
  },
];
