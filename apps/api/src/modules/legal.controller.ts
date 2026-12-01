import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { LegalDocument, LegalDocumentId } from '@installment/api-types';
import { Public } from '../auth/decorators';
import { LEGAL_DOCUMENT_IDS, LEGAL_TEXT } from '../legal/documents';

/**
 * The shopper terms, the seller terms and the privacy policy, for the apps'
 * Terms and Privacy screens.
 *
 * Served rather than built into the apps, like the support contacts: wording a
 * lawyer corrects reaches a phone that installed the app months ago with an API
 * deploy, not a store release. Public, because signup links to them before
 * there is an account, and the app stores need a privacy policy at a public
 * address (the shop and seller websites' `/privacy`, which read this).
 */
@ApiTags('storefront')
@Controller('storefront')
export class LegalController {
  @Public()
  @Get('legal/:document')
  @ApiOperation({
    summary: 'The shopper terms, seller terms or privacy policy, for the legal screens',
    description:
      '`status` is `draft` until a lawyer has checked the wording; the apps say so above it.',
  })
  @ApiParam({ name: 'document', enum: LEGAL_DOCUMENT_IDS })
  document(@Param('document') document: string): LegalDocument {
    if (!isLegalDocumentId(document)) {
      throw new NotFoundException(`There is no legal document called "${document}".`);
    }
    return LEGAL_TEXT[document];
  }
}

function isLegalDocumentId(value: string): value is LegalDocumentId {
  return (LEGAL_DOCUMENT_IDS as readonly string[]).includes(value);
}
