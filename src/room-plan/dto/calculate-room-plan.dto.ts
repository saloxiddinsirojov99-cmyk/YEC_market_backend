import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

const DIRS = ['R', 'D', 'L', 'U', 'S', 'CURVE'] as const;
const CARDINAL_DIRS = ['R', 'D', 'L', 'U'] as const;

export class RoomPlanWallDto {
  @IsOptional()
  @IsInt()
  seq?: number;

  @IsIn(DIRS)
  dir!: (typeof DIRS)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  length?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsIn(CARDINAL_DIRS, { each: true })
  toward?: (typeof CARDINAL_DIRS)[number][];

  @IsOptional()
  @IsNumber()
  confidence?: number;
}

export class CalculateRoomPlanDto {
  @IsArray()
  @ArrayMinSize(3)
  @ValidateNested({ each: true })
  @Type(() => RoomPlanWallDto)
  walls!: RoomPlanWallDto[];

  @IsOptional()
  @IsIn(['HTECH', 'GULLIK', 'UNSURE'])
  patternType?: 'HTECH' | 'GULLIK' | 'UNSURE';

  @IsOptional()
  @IsBoolean()
  patternConsent?: boolean;

  @IsOptional()
  @IsString()
  carpetId?: string;
}
