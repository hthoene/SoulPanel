import { Button } from '@slop2gether/react/button';
import { Component, type ReactNode } from 'react';
import { t } from '../text.ts';

type Props = {
  /** Of what is drawn, if it is known. */
  readonly title?: string | undefined;
  readonly children: ReactNode;
};

/** What cannot be drawn, because a plugin says something nobody has thought of, takes nothing else
 * of the page with it. */
export class Boundary extends Component<Props, { readonly isBroken: boolean }> {
  override state = { isBroken: false };

  static getDerivedStateFromError = () => ({ isBroken: true });

  override render(): ReactNode {
    if (!this.state.isBroken) return this.props.children;
    return (
      <div className="sp-broken">
        {this.props.title && <strong>{this.props.title}</strong>}
        <p className="sp-problem">{t('This part could not be shown.')}</p>
        <Button onClick={() => this.setState({ isBroken: false })}>{t('Try again')}</Button>
      </div>
    );
  }
}
