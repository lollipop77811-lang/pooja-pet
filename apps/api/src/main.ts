import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { MenuModule } from './menu/menu.module.js';
import { MenuSetupModule } from './menu-setup/menu-setup.module.js';
import { RedisIoAdapter } from './realtime/redis-io.adapter.js';
import { applyApiSecurity } from './security/security-headers.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  applyApiSecurity(app);
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Restaurant SaaS Menu API')
    .setDescription('Menu management and POS menu snapshot contract')
    .setVersion('2.0')
    .addBearerAuth()
    .build();
  const menuDocument = SwaggerModule.createDocument(app, swaggerConfig, {
    include: [MenuModule, MenuSetupModule],
  });
  SwaggerModule.setup('api/docs', app, menuDocument);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
