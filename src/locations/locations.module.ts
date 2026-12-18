import { Controller, Get, Global, Header, Module, Query } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';
import { Public } from '../common/decorators';
import { LocationsService } from './locations.service';

/** Codes are short letters, digits, dots and dashes (e.g. BD, US.CA, BD3026, BD3026-T-gulshan). */
const CODE = /^[A-Za-z0-9.-]{1,40}$/;

class CountryQuery {
  @IsString() @Matches(/^[A-Z]{2}$/)
  country: string;
}
class RegionQuery {
  @IsString() @MaxLength(40) @Matches(CODE)
  region: string;
}
class CityQuery {
  @IsString() @MaxLength(40) @Matches(CODE)
  city: string;
}
class AreaQuery {
  @IsString() @MaxLength(40) @Matches(CODE)
  area: string;
}

/** Address dropdown data. Public and identical for everyone, so browsers may cache it for a day. */
@Controller('locations')
@Public()
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get('countries')
  @Header('Cache-Control', 'public, max-age=86400')
  countries() {
    return this.locations.listCountries();
  }

  @Get('regions')
  @Header('Cache-Control', 'public, max-age=86400')
  regions(@Query() query: CountryQuery) {
    return this.locations.listRegions(query.country);
  }

  @Get('cities')
  @Header('Cache-Control', 'public, max-age=86400')
  cities(@Query() query: RegionQuery) {
    return this.locations.listCities(query.region);
  }

  @Get('areas')
  @Header('Cache-Control', 'public, max-age=86400')
  areas(@Query() query: CityQuery) {
    return this.locations.listAreas(query.city);
  }

  @Get('post-offices')
  @Header('Cache-Control', 'public, max-age=86400')
  postOffices(@Query() query: AreaQuery) {
    return this.locations.listPostOffices(query.area);
  }
}

@Global()
@Module({
  controllers: [LocationsController],
  providers: [LocationsService],
  exports: [LocationsService],
})
export class LocationsModule {}
