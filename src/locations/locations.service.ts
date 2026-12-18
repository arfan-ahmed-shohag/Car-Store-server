import { BadRequestException, Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Pair = [code: string, name: string];
type CountryRow = [code: string, name: string, callingCode: string, postalRegex: string];

export interface LocationOption {
  code: string;
  name: string;
}

export interface Country extends LocationOption {
  callingCode: string;
  /** What each level is called in this country; `area` is null when there is no third level. */
  levels: { region: string; city: string; area: string | null };
  /** True when a list of post offices (and their postal codes) exists below the area. */
  postOffices: boolean;
}

/** What a stored address holds: codes for filtering plus the names shown to people. */
export interface ResolvedLocation {
  countryCode: string;
  countryName: string;
  regionCode: string | null;
  regionName: string | null;
  cityCode: string | null;
  cityName: string;
  areaCode: string | null;
  areaName: string | null;
  postalCode: string | null;
}

export interface LocationInput {
  countryCode: string;
  regionCode?: string | null;
  cityCode?: string | null;
  /** Only for countries outside Bangladesh, when the city is not in the list ("Other"). */
  cityName?: string | null;
  areaCode?: string | null;
  postalCode?: string | null;
}

const BD_LEVELS = { region: 'Division', city: 'District', area: 'Upazila / Thana' };
const DEFAULT_LEVELS = { region: 'State / Province', city: 'City', area: null };

const toMap = (pairs: Pair[]) => new Map(pairs.map(([code, name]) => [code, name]));
const toOptions = (map: Map<string, string> | undefined): LocationOption[] =>
  map ? [...map].map(([code, name]) => ({ code, name })) : [];

/**
 * Countries, regions, cities and (Bangladesh) areas and post offices, read once from the
 * bundled data (see scripts/build-locations.mjs). Addresses are stored as codes from these
 * lists, so customers and orders can be filtered exactly.
 */
@Injectable()
export class LocationsService {
  private readonly countryList: Country[];
  private readonly countries = new Map<string, Country & { postalRegex: RegExp | null }>();
  private readonly regions = new Map<string, Map<string, string>>();
  private readonly cities = new Map<string, Map<string, string>>();
  private readonly areas = new Map<string, Map<string, string>>();
  private readonly postOffices = new Map<string, LocationOption[]>();

  constructor() {
    const read = <T>(file: string): T => JSON.parse(readFileSync(join(__dirname, 'data', file), 'utf8')) as T;
    const postcodes = read<Record<string, [office: string, code: string][]>>('postcodes.json');
    for (const [code, name, callingCode, postalRegex] of read<CountryRow[]>('countries.json')) {
      let pattern: RegExp | null = null;
      try {
        pattern = postalRegex ? new RegExp(postalRegex, 'i') : null;
      } catch {
        pattern = null;
      }
      this.countries.set(code, {
        code,
        name,
        callingCode,
        levels: code === 'BD' ? BD_LEVELS : DEFAULT_LEVELS,
        postOffices: code === 'BD',
        postalRegex: pattern,
      });
    }
    this.countryList = [...this.countries.values()].map(({ postalRegex: _ignored, ...country }) => country);
    for (const [country, pairs] of Object.entries(read<Record<string, Pair[]>>('regions.json'))) this.regions.set(country, toMap(pairs));
    for (const [region, pairs] of Object.entries(read<Record<string, Pair[]>>('cities.json'))) this.cities.set(region, toMap(pairs));
    for (const [city, pairs] of Object.entries(read<Record<string, Pair[]>>('areas.json'))) this.areas.set(city, toMap(pairs));
    for (const [area, offices] of Object.entries(postcodes)) {
      this.postOffices.set(area, offices.map(([name, code]) => ({ code, name })));
    }
  }

  listCountries(): Country[] {
    return this.countryList;
  }

  listRegions(country: string): LocationOption[] {
    return toOptions(this.regions.get(country));
  }

  listCities(region: string): LocationOption[] {
    return toOptions(this.cities.get(region));
  }

  listAreas(city: string): LocationOption[] {
    return toOptions(this.areas.get(city));
  }

  listPostOffices(area: string): LocationOption[] {
    return this.postOffices.get(area) ?? [];
  }

  countryName(code: string) {
    return this.countries.get(code)?.name ?? code;
  }

  /**
   * Checks that every code belongs to its parent and returns the names to store with it.
   * Bangladesh needs all three levels; elsewhere the city may be typed when it is not listed.
   */
  resolve(input: LocationInput): ResolvedLocation {
    const country = this.countries.get(input.countryCode);
    if (!country) throw new BadRequestException('Choose a country from the list');

    const regionList = this.regions.get(country.code);
    let regionName: string | null = null;
    if (regionList?.size) {
      regionName = input.regionCode ? regionList.get(input.regionCode) ?? null : null;
      if (!regionName) throw new BadRequestException(`Choose a ${country.levels.region.toLowerCase()} from the list`);
    }
    const regionCode = regionName ? input.regionCode! : null;

    const cityList = regionCode ? this.cities.get(regionCode) : undefined;
    let cityCode: string | null = null;
    let cityName: string;
    if (input.cityCode) {
      const name = cityList?.get(input.cityCode);
      if (!name) throw new BadRequestException(`Choose a ${country.levels.city.toLowerCase()} from the list`);
      cityCode = input.cityCode;
      cityName = name;
    } else {
      const typed = input.cityName?.trim();
      if (country.code === 'BD' || !typed) throw new BadRequestException(`Choose a ${country.levels.city.toLowerCase()}`);
      cityName = typed;
    }

    let areaCode: string | null = null;
    let areaName: string | null = null;
    if (country.levels.area) {
      areaName = cityCode && input.areaCode ? this.areas.get(cityCode)?.get(input.areaCode) ?? null : null;
      if (!areaName) throw new BadRequestException(`Choose an ${country.levels.area.toLowerCase()} from the list`);
      areaCode = input.areaCode!;
    }

    const postalCode = input.postalCode?.trim().toUpperCase() || null;
    if (postalCode && country.postalRegex && !country.postalRegex.test(postalCode)) {
      throw new BadRequestException(`Enter a valid postal code for ${country.name}`);
    }

    return { countryCode: country.code, countryName: country.name, regionCode, regionName, cityCode, cityName, areaCode, areaName, postalCode };
  }
}
