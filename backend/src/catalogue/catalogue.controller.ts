import {
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ListProductsQuery } from './catalogue.dto';
import { CatalogueService } from './catalogue.service';

@Controller()
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('categories')
  categories() {
    return this.catalogue.categories();
  }

  @Get('products')
  list(@Query() query: ListProductsQuery) {
    return this.catalogue.list(query);
  }

  @Get('products/:id')
  product(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.catalogue.product(id);
  }

  @Get('stores/:slug')
  store(@Param('slug') slug: string) {
    return this.catalogue.store(slug);
  }

  @Get('stores/:slug/products')
  storeProducts(
    @Param('slug') slug: string,
    @Query() query: ListProductsQuery,
  ) {
    return this.catalogue.list({ ...query, store: slug });
  }
}

@Module({
  controllers: [CatalogueController],
  providers: [CatalogueService],
  exports: [CatalogueService],
})
export class CatalogueModule {}
