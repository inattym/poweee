import { getCached, setCache } from "../../../lib/udotCache";

/** UDOT rate limit: 10 req / 60 s.
 *  This route fires 3 UDOT calls per invocation, so we cache the
 *  final response for 3 minutes — keeps us well under the cap. */
const CACHE_KEY = "canyon-status";
const CACHE_TTL = 180; // seconds

type CanyonStatus = {
  name: string;
  status: "open" | "closed";
  reason?: string;
  reopen?: string;
};

type CanyonResponse = {
  SR210: CanyonStatus;
  SR190: CanyonStatus;
};

type UdotRoadCondition = {
  RoadwayName?: string | null;
  Restriction?: string | null;
};

type UdotEvent = {
  RoadwayName?: string | null;
  Description?: string | null;
  IsFullClosure?: boolean | null;
};

type UdotAlert = {
  Message?: string | null;
  Notes?: string | null;
};

function matchesCanyon(text: string, canyon: "SR210" | "SR190"): boolean {
  const t = (text || "").toLowerCase();

  if (canyon === "SR210") {
    return (
      t.includes("sr-210") ||
      t.includes("sr210") ||
      t.includes("state route 210") ||
      t.includes("little cottonwood") ||
      t.includes("little cottonwood canyon") ||
      t.includes("little cottonwood canyon rd") ||
      t.includes("lcc")
    );
  }

  if (canyon === "SR190") {
    return (
      t.includes("sr-190") ||
      t.includes("sr190") ||
      t.includes("state route 190") ||
      t.includes("big cottonwood") ||
      t.includes("big cottonwood canyon") ||
      t.includes("big cottonwood canyon rd") ||
      t.includes("bcc")
    );
  }

  return false;
}

function isClosureLike(text: string): boolean {
  const t = (text || "").toLowerCase();

  return (
    t.includes("closed") ||
    t.includes("closure") ||
    t.includes("road closed") ||
    t.includes("intermittent closure") ||
    t.includes("avalanche")
  );
}

function defaultResponse(): CanyonResponse {
  return {
    SR210: { name: "Little Cottonwood Canyon", status: "open" },
    SR190: { name: "Big Cottonwood Canyon", status: "open" },
  };
}

export async function GET() {
  // Return cached response if still fresh
  const cached = getCached<CanyonResponse>(CACHE_KEY);
  if (cached) {
    return Response.json(cached);
  }

  const key = process.env.UDOT_API_KEY;

  if (!key) {
    console.error("Missing UDOT_API_KEY");
    return Response.json(defaultResponse());
  }

  const url = `https://www.udottraffic.utah.gov/api/v2/get/roadconditions?key=${key}&format=json`;

  const res = await fetch(url, {
    headers: {
      "Accept": "application/json"
    },
    cache: "no-store"
  });

  if (!res.ok) {
    console.error("UDOT API request failed:", res.status);
    return Response.json(defaultResponse());
  }

  const data = (await res.json()) as UdotRoadCondition[];

  // Fetch UDOT traffic events (closures, accidents, avalanche mitigation, etc.)
  let events: UdotEvent[] = [];
  try {
    const eventsUrl = `https://www.udottraffic.utah.gov/api/v2/get/event?key=${key}&format=json`;
    const eventsRes = await fetch(eventsUrl, { cache: "no-store" });

    if (eventsRes.ok) {
      events = (await eventsRes.json()) as UdotEvent[];
    }
  } catch (err) {
    console.warn("UDOT events fetch failed:", err);
  }

  // Fetch UDOT alerts (official warnings / major notices)
  let alerts: UdotAlert[] = [];
  try {
    const alertsUrl = `https://www.udottraffic.utah.gov/api/v2/get/alerts?key=${key}&format=json`;
    const alertsRes = await fetch(alertsUrl, { cache: "no-store" });

    if (alertsRes.ok) {
      alerts = (await alertsRes.json()) as UdotAlert[];
    }
  } catch (err) {
    console.warn("UDOT alerts fetch failed:", err);
  }

  let sr210Status: CanyonStatus = {
    name: "Little Cottonwood Canyon",
    status: "open"
  };

  let sr190Status: CanyonStatus = {
    name: "Big Cottonwood Canyon",
    status: "open"
  };

  for (const item of data) {
    const road = (item.RoadwayName || "").toLowerCase();
    const restriction = (item.Restriction || "").toLowerCase();

    if (matchesCanyon(road, "SR210")) {
      if (restriction && restriction !== "none" && isClosureLike(restriction)) {
        sr210Status = {
          name: "Little Cottonwood Canyon",
          status: "closed",
          reason: item.Restriction || restriction,
        };
      }
    }

    if (matchesCanyon(road, "SR190")) {
      if (restriction && restriction !== "none" && isClosureLike(restriction)) {
        sr190Status = {
          name: "Big Cottonwood Canyon",
          status: "closed",
          reason: item.Restriction || restriction,
        };
      }
    }
  }

  // Check UDOT events for canyon closures
  for (const event of events) {
    const road = (event.RoadwayName || "").toLowerCase();
    const description = (event.Description || "").toLowerCase();
    const isClosure = event.IsFullClosure === true;

    if (matchesCanyon(road, "SR210") || matchesCanyon(description, "SR210")) {
      if (isClosure || isClosureLike(description)) {
        sr210Status = {
          name: "Little Cottonwood Canyon",
          status: "closed",
          reason: event.Description || "UDOT event"
        };
      }
    }

    if (matchesCanyon(road, "SR190") || matchesCanyon(description, "SR190")) {
      if (isClosure || isClosureLike(description)) {
        sr190Status = {
          name: "Big Cottonwood Canyon",
          status: "closed",
          reason: event.Description || "UDOT event"
        };
      }
    }
  }

  // Check UDOT alerts for canyon warnings or closures
  for (const alert of alerts) {
    const message = (alert.Message || "").toLowerCase();
    const notes = (alert.Notes || "").toLowerCase();

    if (matchesCanyon(message, "SR210") || matchesCanyon(notes, "SR210")) {
      if (isClosureLike(message) || isClosureLike(notes)) {
        sr210Status = {
          name: "Little Cottonwood Canyon",
          status: "closed",
          reason: alert.Message || "UDOT alert"
        };
      }
    }

    if (matchesCanyon(message, "SR190") || matchesCanyon(notes, "SR190")) {
      if (isClosureLike(message) || isClosureLike(notes)) {
        sr190Status = {
          name: "Big Cottonwood Canyon",
          status: "closed",
          reason: alert.Message || "UDOT alert"
        };
      }
    }
  }

  const response: CanyonResponse = {
    SR210: sr210Status,
    SR190: sr190Status
  };

  setCache(CACHE_KEY, response, CACHE_TTL);
  return Response.json(response);
}

/*
---------------------------------------------------------------------
FUTURE IMPLEMENTATION (when UDOT API key is approved)

const key = process.env.UDOT_API_KEY;

const res = await fetch(
  `https://api.udottraffic.utah.gov/api/events?key=${key}`
);

const events = await res.json();

Then parse events to determine:

SR210 closed → Alta + Snowbird unavailable
SR190 closed → Brighton + Solitude unavailable

---------------------------------------------------------------------
*/
