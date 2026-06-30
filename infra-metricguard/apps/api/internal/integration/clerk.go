package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

// ClerkClient interacts with the Clerk Backend API.
type ClerkClient struct {
	secretKey string
	baseURL   string
	client    *http.Client
}

// NewClerkClient creates a new ClerkClient.
func NewClerkClient(secretKey string) *ClerkClient {
	return &ClerkClient{
		secretKey: secretKey,
		baseURL:   "https://api.clerk.com/v1",
		client:    &http.Client{Timeout: 10 * time.Second},
	}
}

type orgMetadataPatch struct {
	PublicMetadata  map[string]any `json:"public_metadata,omitempty"`
	PrivateMetadata map[string]any `json:"private_metadata,omitempty"`
}

// OrgMetadata is the subset of Clerk's organization response we need for
// server-side reconciliation. The raw license key lives only in
// private_metadata, so callers must never log this struct.
type OrgMetadata struct {
	PublicMetadata  map[string]any `json:"public_metadata"`
	PrivateMetadata map[string]any `json:"private_metadata"`
}

// GetOrgMetadata returns the public/private metadata for one Clerk org.
func (c *ClerkClient) GetOrgMetadata(orgID string) (OrgMetadata, error) {
	if c == nil {
		return OrgMetadata{}, fmt.Errorf("clerk client is nil")
	}
	req, err := http.NewRequest(http.MethodGet,
		fmt.Sprintf("%s/organizations/%s", c.baseURL, orgID), nil)
	if err != nil {
		return OrgMetadata{}, fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Authorization", "Bearer "+c.secretKey)

	resp, err := c.client.Do(req)
	if err != nil {
		return OrgMetadata{}, fmt.Errorf("clerk API call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return OrgMetadata{}, fmt.Errorf("clerk API error: status %d", resp.StatusCode)
	}

	var org OrgMetadata
	if err := json.NewDecoder(resp.Body).Decode(&org); err != nil {
		return OrgMetadata{}, fmt.Errorf("decode organization metadata: %w", err)
	}
	if org.PublicMetadata == nil {
		org.PublicMetadata = map[string]any{}
	}
	if org.PrivateMetadata == nil {
		org.PrivateMetadata = map[string]any{}
	}
	return org, nil
}

// patchOrgMetadata sends a PATCH to Clerk to merge fields into org metadata.
func (c *ClerkClient) patchOrgMetadata(
	orgID string,
	publicFields map[string]any,
	privateFields map[string]any,
) error {
	metadata := orgMetadataPatch{
		PublicMetadata:  publicFields,
		PrivateMetadata: privateFields,
	}

	body, err := json.Marshal(metadata)
	if err != nil {
		return fmt.Errorf("marshal metadata: %w", err)
	}

	req, err := http.NewRequest(http.MethodPatch,
		fmt.Sprintf("%s/organizations/%s", c.baseURL, orgID), bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Authorization", "Bearer "+c.secretKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("clerk API call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("clerk API error: status %d", resp.StatusCode)
	}

	return nil
}

// UpdateOrgTier updates the organization's public_metadata with the tier and Stripe customer ID.
func (c *ClerkClient) UpdateOrgTier(orgID, tier, stripeCustomerID string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"tier":               tier,
		"stripe_customer_id": stripeCustomerID,
	}, nil)
}

// UpdateOrgLicenseKey stores the license key in private_metadata. It also
// clears the legacy public_metadata field so older exposed values are removed
// on the next successful sync.
func (c *ClerkClient) UpdateOrgLicenseKey(orgID, licenseKey string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"metricguard_license_key":         nil,
		"metricguard_license_provisioned": licenseKey != "",
	}, map[string]any{
		"metricguard_license_key": licenseKey,
	})
}

// UpdateOrgOnUpgrade atomically sets tier, Stripe customer, and license key in a single PATCH.
func (c *ClerkClient) UpdateOrgOnUpgrade(orgID, tier, stripeCustomerID, licenseKey string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"tier":                            tier,
		"stripe_customer_id":              stripeCustomerID,
		"metricguard_license_key":         nil,
		"metricguard_license_provisioned": licenseKey != "",
	}, map[string]any{
		"metricguard_license_key": licenseKey,
	})
}
