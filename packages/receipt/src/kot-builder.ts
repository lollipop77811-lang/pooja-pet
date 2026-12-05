import { formatIstDateTime } from './format.js';
import type {
  BuildKotOptions,
  ReceiptBlock,
  ReceiptDocument,
  ReceiptKotInput,
} from './types.js';

function formatOrderTypeLabel(orderType: string): string {
  switch (orderType) {
    case 'DINE_IN':
      return 'Dine-in';
    case 'TAKEAWAY':
      return 'Takeaway';
    case 'DELIVERY':
      return 'Delivery';
    default:
      return orderType;
  }
}

export function buildKotDocument(
  kot: ReceiptKotInput,
  options: BuildKotOptions = {},
): ReceiptDocument {
  const blocks: ReceiptBlock[] = [];

  if (kot.kind === 'CANCEL') {
    blocks.push({
      type: 'text',
      text: '*** CANCELLED ***',
      align: 'center',
      bold: true,
      size: 'large',
    });
  }

  if (options.isReprint) {
    const countSuffix =
      typeof options.reprintCount === 'number' && options.reprintCount > 0
        ? ` #${options.reprintCount}`
        : '';
    blocks.push({
      type: 'text',
      text: `*** REPRINT${countSuffix} ***`,
      align: 'center',
      bold: true,
    });
  }

  blocks.push({
    type: 'text',
    text: kot.stationName.toUpperCase(),
    align: 'center',
    bold: true,
    size: 'large',
  });

  blocks.push({
    type: 'text',
    text: `KOT #${kot.kotNumber}`,
    align: 'center',
    bold: true,
    size: 'large',
  });

  blocks.push({ type: 'separator', char: '=' });

  blocks.push({
    type: 'text',
    text: `Order #${kot.orderNumber}  ${formatOrderTypeLabel(kot.orderType)}`,
    align: 'left',
    bold: true,
  });

  if (kot.tableName) {
    blocks.push({
      type: 'text',
      text: `Table: ${kot.tableName}`,
      align: 'left',
      bold: true,
    });
  } else if (kot.aggregator) {
    const refPart = kot.aggregatorOrderRef ? ` (${kot.aggregatorOrderRef})` : '';
    blocks.push({
      type: 'text',
      text: `Platform: ${kot.aggregator}${refPart}`,
      align: 'left',
      bold: true,
    });
  }

  blocks.push({
    type: 'text',
    text: `Time: ${formatIstDateTime(kot.sentAt)}`,
    align: 'left',
  });

  if (kot.staffName) {
    blocks.push({
      type: 'text',
      text: `Staff: ${kot.staffName}`,
      align: 'left',
    });
  }

  blocks.push({ type: 'separator', char: '-' });

  for (const item of kot.items) {
    const variantSuffix = item.variantName ? ` (${item.variantName})` : '';
    blocks.push({
      type: 'text',
      text: `${item.qty} x ${item.itemName}${variantSuffix}`,
      align: 'left',
      bold: true,
      size: 'large',
    });

    if (item.addons && item.addons.length > 0) {
      for (const addon of item.addons) {
        blocks.push({
          type: 'text',
          text: `  + ${addon.name}`,
          align: 'left',
        });
      }
    }

    if (item.notes && item.notes.trim().length > 0) {
      blocks.push({
        type: 'text',
        text: `  NOTE: ${item.notes.trim()}`,
        align: 'left',
        bold: true,
      });
    }
  }

  if (kot.kind === 'CANCEL') {
    blocks.push({ type: 'separator', char: '-' });
    blocks.push({
      type: 'text',
      text: '*** CANCELLED ***',
      align: 'center',
      bold: true,
      size: 'large',
    });
  }

  return {
    title: `KOT #${kot.kotNumber} - ${kot.stationName}`,
    blocks,
  };
}
