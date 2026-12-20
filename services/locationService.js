const USER_GEO_COOKIE_NAME = 'social_user_geo';
const USER_TZ_COOKIE_NAME = 'social_tz';

const GEO_CACHE = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

function readCache(key) {
    const hit = GEO_CACHE.get(key);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
        GEO_CACHE.delete(key);
        return null;
    }
    return hit.payload;
}

function writeCache(key, payload) {
    if (GEO_CACHE.size > 300) {
        const firstKey = GEO_CACHE.keys().next().value;
        if (firstKey) GEO_CACHE.delete(firstKey);
    }
    GEO_CACHE.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

function isValidCoordPair(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    return (
        Number.isFinite(nLat)
        && Number.isFinite(nLng)
        && nLat >= -90
        && nLat <= 90
        && nLng >= -180
        && nLng <= 180
        && (Math.abs(nLat) > 0.001 || Math.abs(nLng) > 0.001)
    );
}

/**
 * 6371 km Haversine calculation matching DoctorHub location utility.
 */
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(Number(lat2) - Number(lat1));
    const dLon = toRad(Number(lon2) - Number(lon1));
    const a = (
        Math.sin(dLat / 2) * Math.sin(dLat / 2)
        + Math.cos(toRad(Number(lat1)))
        * Math.cos(toRad(Number(lat2)))
        * Math.sin(dLon / 2)
        * Math.sin(dLon / 2)
    );
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100;
}

const CITY_FALLBACK_COORDS = [
    { keywords: /ikoyi|falomo|dolphin estate|bourdillon/i, lat: '6.447400', lng: '3.437800', city: 'Ikoyi, Lagos', state: 'Lagos', postcode: '106104' },
    { keywords: /victoria island|\bvi\b|idowu martins|adeola odeku/i, lat: '6.428100', lng: '3.421900', city: 'Victoria Island, Lagos', state: 'Lagos', postcode: '106104' },
    { keywords: /lagos island|campbell|marina/i, lat: '6.453100', lng: '3.395800', city: 'Lagos Island, Lagos', state: 'Lagos', postcode: '101223' },
    { keywords: /lekki phase 1|admiralty/i, lat: '6.447800', lng: '3.472300', city: 'Lekki Phase 1, Lagos', state: 'Lagos', postcode: '106104' },
    { keywords: /lekki|chevron|ajah/i, lat: '6.469800', lng: '3.585200', city: 'Lekki, Lagos', state: 'Lagos', postcode: '105102' },
    { keywords: /ikeja|allen|obafemi awolowo|mobolaji/i, lat: '6.596500', lng: '3.348900', city: 'Ikeja', state: 'Lagos', postcode: '100271' },
    { keywords: /surulere|bode thomas|adebola/i, lat: '6.505900', lng: '3.356800', city: 'Surulere, Lagos', state: 'Lagos', postcode: '101283' },
    { keywords: /yaba|akoka/i, lat: '6.509500', lng: '3.371100', city: 'Yaba, Lagos', state: 'Lagos', postcode: '101212' },
    { keywords: /lagos|eti osa/i, lat: '6.524400', lng: '3.379200', city: 'Lagos', state: 'Lagos', postcode: '100001' },
    { keywords: /maitama/i, lat: '9.088200', lng: '7.493400', city: 'Maitama, Abuja', state: 'Abuja', postcode: '900271' },
    { keywords: /wuse/i, lat: '9.074800', lng: '7.476000', city: 'Wuse, Abuja', state: 'Abuja', postcode: '900288' },
    { keywords: /garki|apo/i, lat: '9.033900', lng: '7.493900', city: 'Garki, Abuja', state: 'Abuja', postcode: '900247' },
    { keywords: /abuja|fct|federal capital|life camp|gwarinpa/i, lat: '9.076500', lng: '7.398600', city: 'Abuja', state: 'Abuja', postcode: '900001' },
    { keywords: /port harcourt|new gra|rivers/i, lat: '4.815600', lng: '7.049800', city: 'Port Harcourt', state: 'Rivers', postcode: '500001' },
    { keywords: /new bodija|bodija|agodi|ui\b|university of ibadan/i, lat: '7.431200', lng: '3.911400', city: 'New Bodija, Ibadan', state: 'Oyo', postcode: '200212' },
    { keywords: /jericho/i, lat: '7.391800', lng: '3.869400', city: 'Jericho GRA, Ibadan', state: 'Oyo', postcode: '200272' },
    { keywords: /oluyole/i, lat: '7.358500', lng: '3.854000', city: 'Oluyole Estate, Ibadan', state: 'Oyo', postcode: '200262' },
    { keywords: /ring road|mko abiola|challenge|dugbe|mokola/i, lat: '7.367500', lng: '3.873200', city: 'Ring Road, Ibadan', state: 'Oyo', postcode: '200252' },
    { keywords: /akobo|iwo road|egbeda/i, lat: '7.425800', lng: '3.949800', city: 'Akobo, Ibadan', state: 'Oyo', postcode: '200222' },
    { keywords: /ibadan|oyo/i, lat: '7.377500', lng: '3.947000', city: 'Ibadan', state: 'Oyo', postcode: '200001' },
    { keywords: /nassarawa gra|ahmadu bello|kano/i, lat: '11.996400', lng: '8.536400', city: 'Kano', state: 'Kano', postcode: '700213' },
    { keywords: /independence layout|rangers avenue|enugu/i, lat: '6.448300', lng: '7.513900', city: 'Enugu', state: 'Enugu', postcode: '400102' },
    { keywords: /kaduna/i, lat: '10.510500', lng: '7.416500', city: 'Kaduna', state: 'Kaduna', postcode: '800001' },
    { keywords: /benin|edo/i, lat: '6.335000', lng: '5.603700', city: 'Benin City', state: 'Edo', postcode: '300001' },
];

function findNearestPresetByCoords(lat, lng) {
    let best = null;
    let bestKm = 90;
    for (const preset of CITY_FALLBACK_COORDS) {
        const km = calculateDistanceKm(lat, lng, Number(preset.lat), Number(preset.lng));
        if (km < bestKm) {
            bestKm = km;
            best = preset;
        }
    }
    return best;
}

function inferGeoFromText(text) {
    const raw = String(text || '').trim();
    if (!raw || /online/i.test(raw)) return null;
    const hit = CITY_FALLBACK_COORDS.find((p) => p.keywords.test(raw));
    if (!hit) return null;
    return {
        lat: Number(hit.lat),
        lng: Number(hit.lng),
        label: raw,
        city: hit.city,
        state: hit.state,
        country: 'Nigeria',
        postcode: hit.postcode || '',
        source: 'preset',
    };
}

function decodeUserGeoCookie(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
        const decoded = raw.startsWith('{') ? raw : decodeURIComponent(raw);
        const parsed = JSON.parse(decoded);
        if (!isValidCoordPair(parsed.lat, parsed.lng)) return null;
        if (parsed.source !== 'gps' && parsed.source !== 'browser' && parsed.source !== 'manual') {
            return null;
        }
        return {
            lat: Number(parsed.lat),
            lng: Number(parsed.lng),
            label: typeof parsed.label === 'string' ? parsed.label.slice(0, 140) : '',
            city: typeof parsed.city === 'string' ? parsed.city.slice(0, 60) : '',
            state: typeof parsed.state === 'string' ? parsed.state.slice(0, 60) : '',
            country: typeof parsed.country === 'string' ? parsed.country.slice(0, 60) : '',
            source: parsed.source,
            accuracyMeters: typeof parsed.accuracyMeters === 'number' ? parsed.accuracyMeters : null,
            ts: Number(parsed.ts || Date.now()),
        };
    } catch {
        return null;
    }
}

/**
 * Resolves viewer's automatic location (Facebook-style local relevance):
 * 1) Fresh GPS/browser cookie (`social_user_geo`)
 * 2) Logged-in user's synced `geo` coordinates
 * 3) Logged-in user's profile `location` text (inferred to preset coords when available)
 */
function resolveViewerGeo(req) {
    if (!req) return null;

    const u = req.user || null;
    const cookieGeo = decodeUserGeoCookie(req.cookies?.[USER_GEO_COOKIE_NAME]);
    if (cookieGeo) return cookieGeo;

    if (u && u.geo && isValidCoordPair(u.geo.lat, u.geo.lng)) {
        return {
            lat: Number(u.geo.lat),
            lng: Number(u.geo.lng),
            label: u.geo.label || u.location || '',
            city: u.geo.city || '',
            state: u.geo.state || '',
            country: u.geo.country || '',
            source: u.geo.source || 'gps',
        };
    }

    if (u && u.location) {
        const inferred = inferGeoFromText(u.location);
        if (inferred) return inferred;
        return {
            lat: null,
            lng: null,
            label: u.location,
            city: u.location.split(',')[0]?.trim() || '',
            state: u.location.split(',')[1]?.trim() || '',
            country: '',
            source: 'profile_text',
        };
    }

    return null;
}

function normalizePlaceToken(s) {
    return String(s || '')
        .toLowerCase()
        .replace(/\b(state|nigeria|fct|lga|area|city)\b/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Computes a Facebook-style location relevance multiplier & boost:
 * Combines Haversine proximity when coordinates exist + city/state/text match.
 */
function computeLocationRelevance(entity, viewerGeo) {
    if (!viewerGeo || !entity) return { boost: 1.0, distanceKm: null };

    let entityLat = entity.geo && isValidCoordPair(entity.geo.lat, entity.geo.lng) ? Number(entity.geo.lat) : null;
    let entityLng = entity.geo && isValidCoordPair(entity.geo.lat, entity.geo.lng) ? Number(entity.geo.lng) : null;

    const textSources = [
        entity.locationCheckIn,
        entity.location,
        entity.geo?.label,
        entity.geo?.city,
        entity.geo?.state,
        entity.authorId?.location,
        entity.creatorId?.location,
    ].filter(Boolean);

    if (entityLat === null && entity.authorId?.geo && isValidCoordPair(entity.authorId.geo.lat, entity.authorId.geo.lng)) {
        entityLat = Number(entity.authorId.geo.lat);
        entityLng = Number(entity.authorId.geo.lng);
    }

    if (entityLat === null && textSources.length) {
        const inferred = inferGeoFromText(textSources.join(' '));
        if (inferred) {
            entityLat = inferred.lat;
            entityLng = inferred.lng;
        }
    }

    let distanceKm = null;
    if (isValidCoordPair(viewerGeo.lat, viewerGeo.lng) && entityLat !== null && entityLng !== null) {
        distanceKm = calculateDistanceKm(viewerGeo.lat, viewerGeo.lng, entityLat, entityLng);
        if (distanceKm <= 10) return { boost: 2.35, distanceKm };
        if (distanceKm <= 30) return { boost: 1.95, distanceKm };
        if (distanceKm <= 80) return { boost: 1.55, distanceKm };
        if (distanceKm <= 250) return { boost: 1.22, distanceKm };
        return { boost: 1.0, distanceKm };
    }

    // Text fallback match when coords are unavailable on either side
    const vCity = normalizePlaceToken(viewerGeo.city);
    const vState = normalizePlaceToken(viewerGeo.state);
    const hay = normalizePlaceToken(textSources.join(' '));
    if (hay) {
        if (vCity && hay.includes(vCity)) return { boost: 1.85, distanceKm: null };
        if (vState && hay.includes(vState)) return { boost: 1.45, distanceKm: null };
    }
    return { boost: 1.0, distanceKm: null };
}

function buildFormattedAddress(item) {
    const addr = item && item.address && typeof item.address === 'object' ? item.address : {};
    const road = [
        addr.house_number,
        addr.road || addr.pedestrian || addr.residential || addr.footway || addr.neighbourhood,
    ].filter(Boolean).join(' ').trim();
    const suburb = addr.suburb || addr.quarter || addr.city_district || addr.neighbourhood || '';
    const cityName = addr.city || addr.town || addr.village || addr.municipality || addr.county || '';
    const stateName = addr.state || addr.region || addr.state_district || '';
    const countryName = addr.country || '';
    const postcode = addr.postcode || '';

    const parts = Array.from(
        new Set([road, suburb, cityName, stateName, countryName].map((s) => s.trim()).filter(Boolean))
    );
    const rawDisplay = typeof item.display_name === 'string' ? item.display_name.trim() : '';
    const formatted = parts.length > 0 ? parts.join(', ') : rawDisplay;
    return { formatted, postcode, countryName, stateName, cityName };
}

function parseGoogleAddressComponents(comps) {
    const list = Array.isArray(comps) ? comps : [];
    const findByType = (t) => list.find((c) => Array.isArray(c.types) && c.types.includes(t))?.long_name || '';
    return {
        countryName: findByType('country'),
        stateName: findByType('administrative_area_level_1'),
        cityName:
            findByType('locality')
            || findByType('administrative_area_level_2')
            || findByType('sublocality_level_1')
            || findByType('sublocality'),
        postcode: findByType('postal_code'),
    };
}

async function resolveCoordsToItem(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    const cacheKey = `rev:${nLat.toFixed(5)},${nLng.toFixed(5)}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const googleKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (googleKey) {
        try {
            const gRes = await fetch(
                `https://maps.googleapis.com/maps/api/geocode/json?latlng=${nLat},${nLng}&key=${encodeURIComponent(googleKey)}`,
                { signal: AbortSignal.timeout(4500), cache: 'no-store' }
            );
            if (gRes.ok) {
                const gJson = await gRes.json();
                const first = gJson.status === 'OK' ? gJson.results?.[0] : null;
                if (first?.formatted_address) {
                    const info = parseGoogleAddressComponents(first.address_components);
                    const result = {
                        display_name: first.formatted_address,
                        formatted_address: first.formatted_address,
                        latitude: Number(first.geometry?.location?.lat ?? nLat).toFixed(6),
                        longitude: Number(first.geometry?.location?.lng ?? nLng).toFixed(6),
                        postcode: info.postcode,
                        country_name: info.countryName,
                        state_name: info.stateName,
                        city_name: info.cityName,
                    };
                    writeCache(cacheKey, result);
                    return result;
                }
            }
        } catch { }
    }

    try {
        const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${nLat}&lon=${nLng}`,
            {
                headers: {
                    'User-Agent': 'SocialCommunityApp/1.0 (https://localhost)',
                    'Accept-Language': 'en',
                },
                signal: AbortSignal.timeout(4500),
                cache: 'no-store',
            }
        );
        if (res.ok) {
            const raw = await res.json();
            if (!raw.error) {
                const info = buildFormattedAddress(raw);
                if (info.formatted) {
                    const result = {
                        display_name: String(raw.display_name || info.formatted),
                        formatted_address: info.formatted,
                        latitude: nLat.toFixed(6),
                        longitude: nLng.toFixed(6),
                        postcode: info.postcode,
                        country_name: info.countryName,
                        state_name: info.stateName,
                        city_name: info.cityName,
                    };
                    writeCache(cacheKey, result);
                    return result;
                }
            }
        }
    } catch { }

    try {
        const res2 = await fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${nLat}&longitude=${nLng}&localityLanguage=en`,
            { signal: AbortSignal.timeout(4500), cache: 'no-store' }
        );
        if (res2.ok) {
            const bdc = await res2.json();
            const locality = String(bdc.locality || '').trim();
            const cityName = String(bdc.city || locality || '').trim();
            const stateName = String(bdc.principalSubdivision || '').trim();
            const countryName = String(bdc.countryName || '').trim();
            const postcode = String(bdc.postcode || '').trim();
            const formattedParts = Array.from(new Set([locality, cityName, stateName, countryName].filter(Boolean)));
            if (formattedParts.length > 0) {
                const formatted = formattedParts.join(', ');
                const result = {
                    display_name: formatted,
                    formatted_address: formatted,
                    latitude: nLat.toFixed(6),
                    longitude: nLng.toFixed(6),
                    postcode,
                    country_name: countryName,
                    state_name: stateName,
                    city_name: cityName,
                };
                writeCache(cacheKey, result);
                return result;
            }
        }
    } catch { }

    const nearPreset = findNearestPresetByCoords(nLat, nLng);
    if (nearPreset) {
        const formatted = `${nearPreset.city}, ${nearPreset.state}, Nigeria`;
        return {
            display_name: formatted,
            formatted_address: formatted,
            latitude: nLat.toFixed(6),
            longitude: nLng.toFixed(6),
            postcode: nearPreset.postcode || '',
            country_name: 'Nigeria',
            state_name: nearPreset.state,
            city_name: nearPreset.city,
        };
    }

    const coordLabel = `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`;
    return {
        display_name: coordLabel,
        formatted_address: coordLabel,
        latitude: nLat.toFixed(6),
        longitude: nLng.toFixed(6),
        postcode: '',
        country_name: '',
        state_name: '',
        city_name: '',
    };
}

async function forwardGeocodeQuery(q) {
    const clean = String(q || '').trim();
    if (clean.length < 2) return [];

    const cacheKey = `q:${clean.toLowerCase()}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const results = [];
    const googleKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (googleKey) {
        try {
            const gRes = await fetch(
                `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(clean)}&key=${encodeURIComponent(googleKey)}`,
                { signal: AbortSignal.timeout(4500), cache: 'no-store' }
            );
            if (gRes.ok) {
                const gJson = await gRes.json();
                if (gJson.status === 'OK' && Array.isArray(gJson.results)) {
                    for (const item of gJson.results.slice(0, 5)) {
                        const latNum = Number(item.geometry?.location?.lat);
                        const lonNum = Number(item.geometry?.location?.lng);
                        if (!Number.isFinite(latNum) || !Number.isFinite(lonNum) || !item.formatted_address) continue;
                        const info = parseGoogleAddressComponents(item.address_components);
                        results.push({
                            display_name: item.formatted_address,
                            formatted_address: item.formatted_address,
                            latitude: latNum.toFixed(6),
                            longitude: lonNum.toFixed(6),
                            postcode: info.postcode,
                            country_name: info.countryName,
                            state_name: info.stateName,
                            city_name: info.cityName,
                        });
                    }
                }
            }
        } catch { }
    }

    if (results.length === 0) {
        try {
            const res = await fetch(
                `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(clean)}`,
                {
                    headers: {
                        'User-Agent': 'SocialCommunityApp/1.0 (https://localhost)',
                        'Accept-Language': 'en',
                    },
                    signal: AbortSignal.timeout(4500),
                    cache: 'no-store',
                }
            );
            if (res.ok) {
                const arr = await res.json();
                if (Array.isArray(arr)) {
                    for (const item of arr.slice(0, 5)) {
                        const latNum = Number(item.lat);
                        const lonNum = Number(item.lon);
                        if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) continue;
                        const info = buildFormattedAddress(item);
                        results.push({
                            display_name: String(item.display_name || info.formatted),
                            formatted_address: info.formatted,
                            latitude: latNum.toFixed(6),
                            longitude: lonNum.toFixed(6),
                            postcode: info.postcode,
                            country_name: info.countryName,
                            state_name: info.stateName,
                            city_name: info.cityName,
                        });
                    }
                }
            }
        } catch { }
    }

    if (results.length === 0) {
        const presetMatches = CITY_FALLBACK_COORDS.filter((p) => p.keywords.test(clean)).slice(0, 4);
        for (const preset of presetMatches) {
            const formatted = `${preset.city}, ${preset.state}, Nigeria`;
            results.push({
                display_name: formatted,
                formatted_address: formatted,
                latitude: preset.lat,
                longitude: preset.lng,
                postcode: preset.postcode || '',
                country_name: 'Nigeria',
                state_name: preset.state,
                city_name: preset.city,
            });
        }
    }

    if (results.length > 0) writeCache(cacheKey, results);
    return results;
}

function isValidTimeZone(tz) {
    if (!tz || typeof tz !== 'string' || tz.length > 80) return false;
    try {
        Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
        return true;
    } catch {
        return false;
    }
}

function inferTimeZoneFromGeo(geo) {
    if (!geo) return 'Africa/Lagos';
    const hay = [geo.country, geo.state, geo.city, geo.label].filter(Boolean).join(' ').toLowerCase();
    if (!hay) return 'Africa/Lagos';
    if (/\b(nigeria|lagos|abuja|ibadan|kano|port harcourt|enugu|kaduna|benin)\b/i.test(hay)) return 'Africa/Lagos';
    if (/\b(ghana|accra)\b/i.test(hay)) return 'Africa/Accra';
    if (/\b(kenya|nairobi)\b/i.test(hay)) return 'Africa/Nairobi';
    if (/\b(south africa|johannesburg|cape town)\b/i.test(hay)) return 'Africa/Johannesburg';
    if (/\b(france|paris|lyon|marseille)\b/i.test(hay)) return 'Europe/Paris';
    if (/\b(united kingdom|uk|london|manchester|england)\b/i.test(hay)) return 'Europe/London';
    if (/\b(germany|berlin|munich)\b/i.test(hay)) return 'Europe/Berlin';
    if (/\b(canada|toronto|montreal|vancouver)\b/i.test(hay)) return 'America/Toronto';
    if (/\b(united states|usa|new york|california|texas|chicago|miami|san francisco|los angeles)\b/i.test(hay)) return 'America/New_York';
    if (/\b(india|mumbai|delhi|bangalore)\b/i.test(hay)) return 'Asia/Kolkata';
    if (/\b(australia|sydney|melbourne)\b/i.test(hay)) return 'Australia/Sydney';
    return 'Africa/Lagos';
}

function resolveViewerTimeZone(req, geo = null) {
    if (!req) return 'Africa/Lagos';
    const cookieTz = String(req.cookies?.[USER_TZ_COOKIE_NAME] || '').trim();
    if (isValidTimeZone(cookieTz)) return cookieTz;
    const hdrTz = String(req.headers?.['x-timezone'] || '').trim();
    if (isValidTimeZone(hdrTz)) return hdrTz;
    const userTz = String(req.user?.timezone || '').trim();
    if (isValidTimeZone(userTz)) return userTz;
    return inferTimeZoneFromGeo(geo);
}

function isViewerInNigeria(req, geo = null, timeZone = '') {
    const countryHeader = String(req?.headers?.['cf-ipcountry'] || req?.headers?.['x-vercel-ip-country'] || '').trim().toUpperCase();
    if (countryHeader) return countryHeader === 'NG';

    const geoCountry = String(geo?.country || '').trim().toLowerCase();
    if (geoCountry) {
        return geoCountry === 'nigeria' || geoCountry === 'ng';
    }

    const hay = [geo?.state, geo?.city, geo?.label, req?.user?.location].filter(Boolean).join(' ').toLowerCase();
    if (hay) {
        if (/\b(nigeria|lagos|abuja|ibadan|kano|port harcourt|enugu|kaduna|oyo|rivers|fct|benin city)\b/i.test(hay)) {
            return true;
        }
        if (/\b(united states|usa|uk|united kingdom|canada|france|germany|london|paris|new york|tokyo|ghana|kenya|south africa|india|australia|dubai|uae)\b/i.test(hay)) {
            return false;
        }
    }

    const tz = String(timeZone || req?.cookies?.[USER_TZ_COOKIE_NAME] || req?.user?.timezone || '').trim();
    if (tz) {
        if (tz === 'Africa/Lagos') return true;
        return false;
    }

    return true;
}

module.exports = {
    USER_GEO_COOKIE_NAME,
    USER_TZ_COOKIE_NAME,
    CITY_FALLBACK_COORDS,
    isValidCoordPair,
    isValidTimeZone,
    inferTimeZoneFromGeo,
    resolveViewerTimeZone,
    isViewerInNigeria,
    calculateDistanceKm,
    inferGeoFromText,
    decodeUserGeoCookie,
    resolveViewerGeo,
    computeLocationRelevance,
    resolveCoordsToItem,
    forwardGeocodeQuery,
};
