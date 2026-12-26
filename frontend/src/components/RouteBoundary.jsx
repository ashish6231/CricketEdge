import { Component } from 'react'

// Keep navigation mounted when an individual page or its code chunk fails.
export default class RouteBoundary extends Component {
  state = { failed: false, route: this.props.route }

  static getDerivedStateFromProps({ route }, state) {
    return route === state.route ? null : { route, failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section role="alert" className="mx-auto mt-12 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-text-primary">This page couldn’t load</h1>
        <p className="mt-2 text-sm text-text-secondary">Check your connection and reload this page, or choose another tab.</p>
        <button type="button" className="ui-button-primary mt-4 rounded-lg px-4 py-2" onClick={() => window.location.reload()}>Reload page</button>
      </section>
    )
  }
}
