import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, type AuthTokensResponse, type PinLoginResponse } from './auth.service.js';
import { Public } from './decorators/public.decorator.js';
import {
  LoginRequestDto,
  PinLoginDto,
  RefreshTokenDto,
  SignupDto,
  VerifyOtpDto,
} from './dto/auth.dto.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('signup')
  @HttpCode(HttpStatus.OK)
  signup(@Body() dto: SignupDto, @Req() req: Request): Promise<{ message: string }> {
    return this.authService.requestSignup(dto, this.extractIp(req));
  }

  @Post('signup/verify')
  @HttpCode(HttpStatus.CREATED)
  verifySignup(@Body() dto: VerifyOtpDto, @Req() req: Request): Promise<AuthTokensResponse> {
    return this.authService.verifySignup(dto, this.extractIp(req));
  }

  @Post('login/request')
  @HttpCode(HttpStatus.OK)
  requestLogin(
    @Body() dto: LoginRequestDto,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.requestLogin(dto, this.extractIp(req));
  }

  @Post('login/verify')
  @HttpCode(HttpStatus.OK)
  verifyLogin(@Body() dto: VerifyOtpDto, @Req() req: Request): Promise<AuthTokensResponse> {
    return this.authService.verifyLogin(dto, this.extractIp(req));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request): Promise<AuthTokensResponse> {
    return this.authService.refresh(dto, this.extractIp(req));
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@Body() dto: RefreshTokenDto, @Req() req: Request): Promise<{ message: string }> {
    return this.authService.logout(dto, this.extractIp(req));
  }

  @Post('pin-login')
  @HttpCode(HttpStatus.OK)
  pinLogin(@Body() dto: PinLoginDto, @Req() req: Request): Promise<PinLoginResponse> {
    return this.authService.pinLogin(dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
