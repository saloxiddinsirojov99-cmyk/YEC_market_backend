import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CartPreviewDto } from './dto/cart-preview.dto';
import { UpdateCartItemDto, UpsertCartItemDto } from './dto/cart-item.dto';
import { CartService } from './cart.service';

@ApiTags('Cart')
@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @ApiOperation({ summary: 'Savatni oldindan hisoblash' })
  @ApiResponse({ status: 200, description: 'Hisob-kitob muvaffaqiyatli.' })
  @ApiBody({ type: CartPreviewDto })
  @Public()
  @Post('preview')
  preview(@Body() dto: CartPreviewDto) {
    return this.cartService.preview(dto);
  }

  @ApiOperation({ summary: 'Foydalanuvchi savatini olish' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  getUserCart(@CurrentUser() user: { sub: string }) {
    return this.cartService.getUserCart(user.sub);
  }

  @ApiOperation({ summary: "Savatga mahsulot qo'shish" })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('items')
  addItem(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpsertCartItemDto,
  ) {
    return this.cartService.addItemForUser(user.sub, dto);
  }

  @ApiOperation({ summary: 'Savatdagi mahsulotni yangilash' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('items')
  updateItem(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpdateCartItemDto,
  ) {
    return this.cartService.updateItemForUser(user.sub, dto);
  }

  @ApiOperation({ summary: "Savatdan mahsulotni o'chirish" })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete('items')
  removeItem(
    @CurrentUser() user: { sub: string },
    @Query('carpetId') carpetId: string,
    @Query('widthCm') widthCm?: string,
    @Query('lengthCm') lengthCm?: string,
  ) {
    return this.cartService.removeItemForUser(
      user.sub,
      carpetId,
      widthCm ? Number(widthCm) : undefined,
      lengthCm ? Number(lengthCm) : undefined,
    );
  }

  @ApiOperation({ summary: 'Savatni tozalash' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete()
  clearCart(@CurrentUser() user: { sub: string }) {
    return this.cartService.clearUserCart(user.sub);
  }
}
