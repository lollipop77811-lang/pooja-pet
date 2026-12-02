import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequireAnyPermission } from '../auth/decorators/require-permission.decorator.js';
import { ItemsService } from './items.service.js';

@Controller('outlets')
export class OutletAvailabilityController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get(':id/availability')
  @RequireAnyPermission('menu.edit', 'item.toggle', 'order.create')
  getAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ outletId: string; unavailableItemIds: string[] }> {
    return this.itemsService.getOutletUnavailableItemIds(user, id);
  }
}
