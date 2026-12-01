import { CategorySelector } from '@components/admin/CategorySelector.js';
import Area from '@components/common/Area.js';
import { Editor } from '@components/common/form/Editor.js';
import { InputField } from '@components/common/form/InputField.js';
import { NumberField } from '@components/common/form/NumberField.js';
import { SelectField } from '@components/common/form/SelectField.js';
import { Button } from '@components/common/ui/Button.js';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@components/common/ui/Card.js';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@components/common/ui/Dialog.js';
import { Label } from '@components/common/ui/Label.js';
import { _ } from '@evershop/evershop/lib/locale/translate/_';
import React from 'react';
import { useQuery } from 'urql';
import './General.scss';
import { useFormContext } from 'react-hook-form';

const SKUAndPrice: React.FC<{
  sku: string;
  price: {
    value: number | undefined;
  };
  setting: {
    storeCurrency: string;
    weightUnit: string;
  };
}> = ({ sku, price, setting }) => {
  return (
    <div className="grid grid-cols-2 gap-2">
      <InputField
        name="sku"
        label={_('SKU')}
        placeholder={_('Enter SKU')}
        defaultValue={sku}
        required
        helperText={_('SKU must be unique')}
      />
      <NumberField
        name="price"
        placeholder={_('Enter price')}
        label={_('Price')}
        defaultValue={price?.value}
        unit={setting.storeCurrency}
        min={0}
        required
      />
    </div>
  );
};

const CategoryQuery = `
  query Query ($id: Int!) {
    category(id: $id) {
      categoryId
      name
      path {
        name
      }
    }
  }
`;

const ProductCategory: React.FC<{
  categoryId: number;
  onChange: () => void;
  onUnassign: () => void;
}> = ({ categoryId, onChange, onUnassign }) => {
  const [result] = useQuery({
    query: CategoryQuery,
    variables: {
      id: categoryId
    }
  });
  const { data, fetching, error } = result;
  if (error) {
    return (
      <p className="text-destructive">
        {_('There was an error fetching categories.')}
        {error.message}
      </p>
    );
  }
  if (fetching) {
    return <span>{_('Loading...')}</span>;
  }
  return (
    <div>
      {data.category.path.map((item, index) => (
        <span key={item.name} className="text-gray-500">
          {item.name}
          {index < data.category.path.length - 1 && ' > '}
        </span>
      ))}
      <span className="text-interactive pl-5">
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onChange();
          }}
        >
          {_('Change')}
        </a>
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onUnassign();
          }}
          className="text-destructive ml-5"
        >
          {_('Unassign')}
        </a>
      </span>
    </div>
  );
};

const CategorySelect: React.FC<{
  product?:
    | {
        category?: {
          categoryId: number;
          name?: string;
          path?: Array<{ name: string }>;
        };
      }
    | undefined;
}> = ({ product }) => {
  const { setValue, register } = useFormContext();
  const [category, setCategory] = React.useState(
    product ? product.category : null
  );
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const onSelect = (categoryId) => {
    setCategory({ categoryId });
    setValue('category_id', categoryId || '', {
      shouldDirty: true,
      shouldTouch: true
    });
    setDialogOpen(false);
  };

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <div className="space-y-3">
        <Label>{_('Category')}</Label>
        {/* Always mounted: the form unregisters a field whose input unmounts
            (`shouldUnregister`), so an input inside the assigned-category view
            vanished on Unassign and the save left the old category in place.
            Empty means no category (the update service reads "" as null). */}
        <input
          type="hidden"
          {...register('category_id')}
          value={category?.categoryId ?? ''}
        />
        {category && (
          <div className="border rounded border-border p-2">
            <ProductCategory
              categoryId={category.categoryId}
              onChange={() => {
                setDialogOpen(true);
              }}
              onUnassign={() => {
                setCategory(null);
                setValue('category_id', '', {
                  shouldDirty: true,
                  shouldTouch: true
                });
              }}
            />
          </div>
        )}
        {!category && (
          <Button
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.preventDefault();
              setDialogOpen(true);
            }}
          >
            {_('Select category')}
          </Button>
        )}
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{_('Select Category')}</DialogTitle>
          </DialogHeader>
          <CategorySelector
            onSelect={onSelect}
            onUnSelect={() => {}}
            selectedCategories={category ? [category] : []}
          />
        </DialogContent>
      </div>
    </Dialog>
  );
};

interface GeneralProps {
  product?: {
    description?: Array<{
      id: string;
      size: number;
      columns: Array<{
        id: string;
        size: number;
        data: object;
      }>;
    }>;
    name: string;
    price: {
      regular: {
        currency: string;
        value: number;
      };
    };
    productId: number;
    uuid: string;
    taxClass: number;
    sku: string;
    weight: {
      unit: string;
      value: number;
    };
    category?: {
      categoryId: number;
      name?: string;
      path?: Array<{ name: string }>;
    };
  };
  setting: {
    storeCurrency: string;
    weightUnit: string;
  };
  productTaxClasses: {
    items: Array<{
      value: number;
      text: string;
    }>;
  };
  duplicateSource?: {
    productId: number;
  } | null;
}
export default function General({
  product,
  setting,
  productTaxClasses: { items: taxClasses },
  duplicateSource
}: GeneralProps) {
  // Duplicate mode (productNew?duplicate=<uuid>): the form is prefilled from
  // the source product, but the SKU must be unique and an identical name is
  // ambiguous in the grid — suffix both defaults.
  const defaultName =
    duplicateSource && product?.name ? `${product.name} (copy)` : product?.name;
  const defaultSku =
    duplicateSource && product?.sku
      ? `${product.sku}-copy`
      : product?.sku || '';
  return (
    <Card>
      <CardHeader>
        <CardTitle>{_('General Information')}</CardTitle>
        <CardDescription>
          {_('Manage the general information of the product.')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Area
          id="productEditGeneral"
          className="flex flex-col gap-2"
          coreComponents={[
            {
              component: {
                default: (
                  <InputField
                    name="name"
                    placeholder={_('Enter product name')}
                    label={_('Product Name')}
                    defaultValue={defaultName}
                    required
                    helperText={_('Product name is required')}
                  />
                )
              },
              sortOrder: 10,
              id: 'name'
            },
            {
              component: {
                default: (
                  <SKUAndPrice
                    sku={defaultSku}
                    price={
                      product?.price.regular || {
                        value: undefined
                      }
                    }
                    setting={setting}
                  />
                )
              },
              sortOrder: 20,
              id: 'SKUAndPrice'
            },
            {
              component: {
                default: <CategorySelect product={product} />
              },
              sortOrder: 22,
              id: 'category'
            },
            {
              component: {
                default: (
                  <SelectField
                    name="tax_class"
                    label={_('Tax Class')}
                    options={taxClasses.map((taxClass) => ({
                      value: taxClass.value,
                      label: taxClass.text
                    }))}
                    defaultValue={product?.taxClass || ''}
                    required
                    validation={{ required: true }}
                  />
                )
              },
              sortOrder: 25,
              id: 'tax_class'
            },
            {
              component: {
                default: (
                  <Editor
                    name="description"
                    label={_('Description')}
                    value={product?.description}
                  />
                )
              },
              sortOrder: 30,
              id: 'description'
            }
          ]}
        />
      </CardContent>
    </Card>
  );
}

export const layout = {
  areaId: 'leftSide',
  sortOrder: 10
};

export const query = `
  query Query {
    product(id: getContextValue("productId", null)) {
      productId
      uuid
      name
      description
      sku
      taxClass
      price {
        regular {
          value
          currency
        }
      }
      weight {
        value
        unit
      }
      category {
        categoryId
        path {
          name
        }
      }
    }
    duplicateSource: product(id: getContextValue("duplicateSourceId", null)) {
      productId
    }
    setting {
      weightUnit
      storeCurrency
    }
    productTaxClasses: taxClasses {
      items {
        value: taxClassId
        text: name
      }
    }
  }
`;
