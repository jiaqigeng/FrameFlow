import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { FetchError } from "aws-jwt-verify/error";

export interface CognitoIdentity {
  issuer: string;
  subject: string;
}

interface ApiRequest {
  headers: { authorization?: string };
  identity?: CognitoIdentity;
}

export function createCognitoVerifier(userPoolId: string, clientId: string) {
  return CognitoJwtVerifier.create({
    userPoolId,
    clientId,
    tokenUse: "access",
    customJwtCheck: ({ payload }) => {
      if (!Number.isFinite(payload.exp) || typeof payload.sub !== "string" || !payload.sub.trim()) {
        throw new UnauthorizedException();
      }
    },
  });
}

export const cognitoVerifierProvider = {
  provide: Symbol("Cognito access token verifier"),
  useFactory() {
    const { COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID } = process.env;
    if (!COGNITO_USER_POOL_ID && !COGNITO_CLIENT_ID) return null;
    if (!COGNITO_USER_POOL_ID || !COGNITO_CLIENT_ID) {
      throw new Error("Set both COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID.");
    }
    return createCognitoVerifier(COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID);
  },
};

@Injectable()
export class CognitoAuthGuard implements CanActivate {
  constructor(
    @Inject(cognitoVerifierProvider.provide)
    private readonly verifier: ReturnType<typeof createCognitoVerifier> | null,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    const bearer = /^Bearer +([^\s,]+)$/i.exec(request.headers.authorization ?? "");
    if (!bearer) throw new UnauthorizedException();
    if (!this.verifier) throw new ServiceUnavailableException("Sign-in is not configured.");
    try {
      const claims = await this.verifier.verify(bearer[1]);
      request.identity = { issuer: claims.iss, subject: claims.sub };
    } catch (error) {
      if (error instanceof FetchError) {
        throw new ServiceUnavailableException("Sign-in verification is temporarily unavailable.");
      }
      throw new UnauthorizedException();
    }
    return true;
  }
}

export const AuthenticatedUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CognitoIdentity => {
    const { identity } = context.switchToHttp().getRequest<ApiRequest>();
    if (!identity) throw new UnauthorizedException();
    return identity;
  },
);
